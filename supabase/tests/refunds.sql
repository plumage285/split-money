-- 退款測試（SPEC 5.6.1）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-c@test.invalid'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-d@test.invalid');

insert into public.profiles (id, display_name) values
  ('00000000-0000-4000-8000-0000000000a1', '測試甲'),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙'),
  ('00000000-0000-4000-8000-0000000000c1', '測試丙'),
  ('00000000-0000-4000-8000-0000000000d1', '測試丁');

insert into public.persons (id, user_id, created_by) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d1');

set local role authenticated;

-- 甲建立群組（甲、乙、丙），甲付 1000 三人分攤，乙丙先把錢還給甲
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.create_group('00000000-0000-4000-8000-000000000f01', '退款測試', 'TWD', 'test-invite-token-r001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}]');
  perform public.upsert_expense('{
    "id": "00000000-0000-4000-8000-0000000000e1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "title": "一日遊", "category": "entertainment",
    "amount_original": 1000, "currency": "TWD", "exchange_rate": 1, "amount": 1000,
    "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
    "occurred_at": "2027-01-01T12:00:00Z",
    "splits": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 334},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 333},
      {"person_id": "00000000-0000-4000-8000-0000000000c2", "share": 333}
    ]}');
  perform public.upsert_repayment('{"id": "00000000-0000-4000-8000-00000000aa01",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "from_person_id": "00000000-0000-4000-8000-0000000000b2", "to_person_id": "00000000-0000-4000-8000-0000000000a2",
    "amount": 333, "occurred_at": "2027-01-02T12:00:00Z"}'::jsonb);
  perform public.upsert_repayment('{"id": "00000000-0000-4000-8000-00000000aa02",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "from_person_id": "00000000-0000-4000-8000-0000000000c2", "to_person_id": "00000000-0000-4000-8000-0000000000a2",
    "amount": 333, "occurred_at": "2027-01-02T12:00:00Z"}'::jsonb);
end $$;

reset role;
do $$
begin
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 0,
    '退款前大家應該已經結清';
end $$;
set local role authenticated;

-- 部分退款 100 給甲：依份額 334/333/333 分配，多出的 1 元給餘數最大的甲
do $$
begin
  perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb01",
    "expense_id": "00000000-0000-4000-8000-0000000000e1",
    "received_by_person_id": "00000000-0000-4000-8000-0000000000a2",
    "amount_original": 100, "amount": 100, "occurred_at": "2027-01-05T12:00:00Z", "note": "部分退款"}');
  assert (select count(*) from public.activities where action = 'refund_created') = 1, '新增退款應留下動態';
end $$;

reset role;
do $$
begin
  assert (select amount from public._refund_shares('00000000-0000-4000-8000-000000000f01')
    where person_id = '00000000-0000-4000-8000-0000000000a2') = 34, '甲應扣回 34';
  assert (select amount from public._refund_shares('00000000-0000-4000-8000-000000000f01')
    where person_id = '00000000-0000-4000-8000-0000000000b2') = 33, '乙應扣回 33';
  -- 甲收到 100、自己扣回 34：要退給乙丙各 33
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = -66,
    '甲應待付 66';
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000b2') = 33,
    '乙應待收 33';
end $$;
set local role authenticated;

-- 改成全額退款：同一筆改金額，留下修改動態
do $$
begin
  perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb01",
    "expense_id": "00000000-0000-4000-8000-0000000000e1",
    "received_by_person_id": "00000000-0000-4000-8000-0000000000a2",
    "amount_original": 1000, "amount": 1000, "occurred_at": "2027-01-05T12:00:00Z", "note": "行程取消"}');
  assert (select count(*) from public.activities where action = 'refund_updated') = 1, '修改退款應留下動態';

  -- 退款加總不能超過帳款金額
  begin
    perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb02",
      "expense_id": "00000000-0000-4000-8000-0000000000e1",
      "received_by_person_id": "00000000-0000-4000-8000-0000000000a2",
      "amount_original": 1, "amount": 1, "occurred_at": "2027-01-06T12:00:00Z"}');
    raise exception 'expected refund_exceeds';
  exception when others then
    if sqlerrm <> 'refund_exceeds' then raise; end if;
  end;

  -- 帳款金額不能改到比已退的還少
  begin
    perform public.upsert_expense('{
      "id": "00000000-0000-4000-8000-0000000000e1",
      "group_id": "00000000-0000-4000-8000-000000000f01",
      "title": "一日遊", "category": "entertainment",
      "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
      "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
      "occurred_at": "2027-01-01T12:00:00Z",
      "splits": [
        {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 300},
        {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 300},
        {"person_id": "00000000-0000-4000-8000-0000000000c2", "share": 300}
      ]}');
    raise exception 'expected refund_exceeds on expense';
  exception when others then
    if sqlerrm <> 'refund_exceeds' then raise; end if;
  end;

  -- 收到退款的人必須是群組成員
  begin
    perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb03",
      "expense_id": "00000000-0000-4000-8000-0000000000e1",
      "received_by_person_id": "00000000-0000-4000-8000-0000000000d2",
      "amount_original": 1, "amount": 1, "occurred_at": "2027-01-06T12:00:00Z"}');
    raise exception 'expected invalid_person';
  exception when others then
    if sqlerrm <> 'invalid_person' then raise; end if;
  end;

  -- 金額必須大於 0
  begin
    perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb04",
      "expense_id": "00000000-0000-4000-8000-0000000000e1",
      "received_by_person_id": "00000000-0000-4000-8000-0000000000a2",
      "amount_original": 0, "amount": 0, "occurred_at": "2027-01-06T12:00:00Z"}');
    raise exception 'expected invalid_amount';
  exception when others then
    if sqlerrm <> 'invalid_amount' then raise; end if;
  end;

  assert jsonb_array_length(public.sync_pull_refunds(null)) = 1, '成員應同步到退款';
end $$;

reset role;
do $$
begin
  -- 全額退款：甲收到 1000 要退給乙丙各 333
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = -666,
    '甲應待付 666';
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000c2') = 333,
    '丙應待收 333';
  assert not public._group_settled('00000000-0000-4000-8000-000000000f01'), '退款後群組不應是結清';
end $$;
set local role authenticated;

-- 非成員不能記退款，也同步不到
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000d1", "role": "authenticated"}';
do $$
begin
  begin
    perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb05",
      "expense_id": "00000000-0000-4000-8000-0000000000e1",
      "received_by_person_id": "00000000-0000-4000-8000-0000000000d2",
      "amount_original": 1, "amount": 1, "occurred_at": "2027-01-06T12:00:00Z"}');
    raise exception 'expected not_a_member';
  exception when others then
    if sqlerrm <> 'not_a_member' then raise; end if;
  end;
  assert jsonb_array_length(public.sync_pull_refunds(null)) = 0, '非成員不應同步到退款';
  assert (select count(*) from public.expense_refunds) = 0, '非成員不應讀到退款';
end $$;

-- 乙也可以刪除退款，刪除後恢復結清
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
begin
  perform public.delete_refund('00000000-0000-4000-8000-00000000bb01');
  perform public.delete_refund('00000000-0000-4000-8000-00000000bb01'); -- 重送不出錯
  assert (select count(*) from public.activities where action = 'refund_deleted') = 1, '刪除退款應留下一筆動態';
end $$;

reset role;
do $$
begin
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 0,
    '刪除退款後應恢復結清';
end $$;

select 'all_tests_passed' as result;
rollback;
