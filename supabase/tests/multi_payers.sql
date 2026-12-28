-- 多人付款測試（SPEC 5.6.2）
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

-- 甲建立群組（甲、乙、丙）。晚餐 900：甲付 600、乙付 300，三人各分攤 300
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.create_group('00000000-0000-4000-8000-000000000f01', '多人付款測試', 'TWD', 'test-invite-token-m001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}]');
  perform public.upsert_expense('{
    "id": "00000000-0000-4000-8000-0000000000e1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "title": "晚餐", "category": "food",
    "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
    "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
    "payers": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "amount_original": 600, "amount": 600},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "amount_original": 300, "amount": 300}
    ],
    "occurred_at": "2027-01-01T12:00:00Z",
    "splits": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 300},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 300},
      {"person_id": "00000000-0000-4000-8000-0000000000c2", "share": 300}
    ]}');

  assert (select count(*) from public.expense_payers) = 2, '應存兩個付款人';
  assert jsonb_array_length(public.sync_pull_expense_payers(null)) = 2, '成員應同步到付款人';
  assert (select jsonb_array_length(diff->'payers') from public.activities where action = 'expense_created') = 2,
    '動態應記下付款人';

  -- 加總對不上
  begin
    perform public.upsert_expense('{
      "id": "00000000-0000-4000-8000-0000000000e2",
      "group_id": "00000000-0000-4000-8000-000000000f01",
      "title": "錯的", "category": "food",
      "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
      "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
      "payers": [
        {"person_id": "00000000-0000-4000-8000-0000000000a2", "amount_original": 600, "amount": 600},
        {"person_id": "00000000-0000-4000-8000-0000000000b2", "amount_original": 200, "amount": 200}
      ],
      "occurred_at": "2027-01-01T12:00:00Z",
      "splits": [{"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 900}]}');
    raise exception 'expected invalid_payers';
  exception when others then
    if sqlerrm <> 'invalid_payers' then raise; end if;
  end;

  -- 同一人出現兩次
  begin
    perform public.upsert_expense('{
      "id": "00000000-0000-4000-8000-0000000000e2",
      "group_id": "00000000-0000-4000-8000-000000000f01",
      "title": "錯的", "category": "food",
      "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
      "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
      "payers": [
        {"person_id": "00000000-0000-4000-8000-0000000000a2", "amount_original": 600, "amount": 600},
        {"person_id": "00000000-0000-4000-8000-0000000000a2", "amount_original": 300, "amount": 300}
      ],
      "occurred_at": "2027-01-01T12:00:00Z",
      "splits": [{"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 900}]}');
    raise exception 'expected invalid_payers';
  exception when others then
    if sqlerrm <> 'invalid_payers' then raise; end if;
  end;

  -- 付款人不在群組
  begin
    perform public.upsert_expense('{
      "id": "00000000-0000-4000-8000-0000000000e2",
      "group_id": "00000000-0000-4000-8000-000000000f01",
      "title": "錯的", "category": "food",
      "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
      "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
      "payers": [
        {"person_id": "00000000-0000-4000-8000-0000000000a2", "amount_original": 600, "amount": 600},
        {"person_id": "00000000-0000-4000-8000-0000000000d2", "amount_original": 300, "amount": 300}
      ],
      "occurred_at": "2027-01-01T12:00:00Z",
      "splits": [{"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 900}]}');
    raise exception 'expected invalid_payers';
  exception when others then
    if sqlerrm <> 'invalid_payers' then raise; end if;
  end;
end $$;

reset role;
do $$
begin
  -- 甲 600-300 = +300；乙 300-300 = 0；丙 -300
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 300,
    '甲應待收 300';
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000b2') = 0,
    '乙應已平衡';
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000c2') = -300,
    '丙應待付 300';
end $$;
set local role authenticated;

-- 退款 300 給乙：份額各扣回 100，乙收到 300
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
begin
  perform public.upsert_refund('{"id": "00000000-0000-4000-8000-00000000bb01",
    "expense_id": "00000000-0000-4000-8000-0000000000e1",
    "received_by_person_id": "00000000-0000-4000-8000-0000000000b2",
    "amount_original": 300, "amount": 300, "occurred_at": "2027-01-02T12:00:00Z"}');
end $$;

reset role;
do $$
begin
  -- 甲 600-200 = +400；乙 300-200-300 = -200；丙 -200
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 400,
    '退款後甲應待收 400';
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000b2') = -200,
    '退款後乙應待付 200';
end $$;
set local role authenticated;

-- 非成員讀不到付款人
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000d1", "role": "authenticated"}';
do $$
begin
  assert jsonb_array_length(public.sync_pull_expense_payers(null)) = 0, '非成員不應同步到付款人';
end $$;

-- 改回單人付款：付款人資料清掉
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
begin
  perform public.delete_refund('00000000-0000-4000-8000-00000000bb01');
  perform public.upsert_expense('{
    "id": "00000000-0000-4000-8000-0000000000e1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "title": "晚餐", "category": "food",
    "amount_original": 900, "currency": "TWD", "exchange_rate": 1, "amount": 900,
    "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
    "occurred_at": "2027-01-01T12:00:00Z",
    "splits": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 300},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 300},
      {"person_id": "00000000-0000-4000-8000-0000000000c2", "share": 300}
    ]}');
  assert (select count(*) from public.expense_payers) = 0, '改回單人付款應清掉付款人';
  assert (select count(*) from public.activities where action = 'expense_updated') = 1, '修改付款人應留下動態';
end $$;

reset role;
do $$
begin
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 600,
    '單人付款後甲應待收 600';
end $$;
set local role authenticated;

select 'all_tests_passed' as result;
rollback;
