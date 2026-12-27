-- 帳款、還款、動態測試（SPEC 5.6 ~ 5.9、6.3）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-c@test.invalid');

insert into public.profiles (id, display_name) values
  ('00000000-0000-4000-8000-0000000000a1', '測試甲'),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙'),
  ('00000000-0000-4000-8000-0000000000c1', '測試丙');

insert into public.persons (id, user_id, created_by) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1');

set local role authenticated;

-- ---------- 甲：建立群組（甲、乙、虛擬小明），新增帳款 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare
  n int;
  expense jsonb := '{
    "id": "00000000-0000-4000-8000-0000000000e1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "title": "晚餐", "category": "food",
    "amount_original": 100, "currency": "TWD", "exchange_rate": 1, "amount": 100,
    "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
    "occurred_at": "2027-01-01T12:00:00Z",
    "splits": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 34},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 33},
      {"person_id": "00000000-0000-4000-8000-0000000000d2", "share": 33}
    ]
  }';
begin
  perform public.create_group(
    '00000000-0000-4000-8000-000000000f01', '測試群組', 'TWD', 'test-invite-token-0001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "小明"}]'
  );

  perform public.upsert_expense(expense);
  perform public.upsert_expense(expense); -- 重送不會重複，也不會產生新動態

  select count(*) into n from public.activities
  where group_id = '00000000-0000-4000-8000-000000000f01' and action = 'expense_created';
  assert n = 1, format('應該只有 1 筆新增帳款的動態，實際 %s', n);

  -- 修改標題：記下修改前後
  perform public.upsert_expense(expense || '{"title": "燒肉晚餐"}');
  assert exists (
    select 1 from public.activities
    where action = 'expense_updated'
      and diff->'changes'->'title'->>'old' = '晚餐'
      and diff->'changes'->'title'->>'new' = '燒肉晚餐'
  ), '修改動態應包含標題的新舊值';

  -- 分攤總和不等於金額
  begin
    perform public.upsert_expense(expense || '{"amount": 101}');
    raise exception 'expected invalid_splits';
  exception when others then
    if sqlerrm <> 'invalid_splits' then raise; end if;
  end;

  -- 付款人不是成員
  begin
    perform public.upsert_expense(expense || '{"payer_person_id": "00000000-0000-4000-8000-0000000000c2"}');
    raise exception 'expected invalid_person';
  exception when others then
    if sqlerrm <> 'invalid_person' then raise; end if;
  end;

  -- 不能直接寫資料表
  begin
    update public.expenses set amount = 1;
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 內部函式前端無法呼叫，用管理者身份檢查淨額
reset role;
do $$
begin
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2') = 66,
    '甲付 100、分攤 34，淨額應為 +66';
end $$;
set local role authenticated;

-- ---------- 丙：不是成員 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
begin
  assert not exists (select 1 from public.expenses), '丙不應該看到帳款';
  assert not exists (select 1 from public.expense_splits), '丙不應該看到分攤';
  assert not exists (select 1 from public.activities), '丙不應該看到動態';

  begin
    perform public.delete_expense('00000000-0000-4000-8000-0000000000e1');
    raise exception 'expected not_a_member';
  exception when others then
    if sqlerrm <> 'not_a_member' then raise; end if;
  end;
end $$;

-- ---------- 乙：還款給甲，然後退出 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
begin
  perform public.upsert_repayment('{
    "id": "00000000-0000-4000-8000-0000000000f1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "from_person_id": "00000000-0000-4000-8000-0000000000b2",
    "to_person_id": "00000000-0000-4000-8000-0000000000a2",
    "amount": 33, "occurred_at": "2027-01-02T00:00:00Z"
  }');
end $$;

reset role;
do $$
begin
  assert public._member_balance('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000b2') = 0,
    '乙還款後淨額應為 0';
end $$;
set local role authenticated;

do $$
begin
  -- 自己付給自己不行
  begin
    perform public.upsert_repayment('{
      "id": "00000000-0000-4000-8000-0000000000f2",
      "group_id": "00000000-0000-4000-8000-000000000f01",
      "from_person_id": "00000000-0000-4000-8000-0000000000b2",
      "to_person_id": "00000000-0000-4000-8000-0000000000b2",
      "amount": 1, "occurred_at": "2027-01-02T00:00:00Z"
    }');
    raise exception 'expected invalid_person';
  exception when others then
    if sqlerrm <> 'invalid_person' then raise; end if;
  end;

  -- 淨額為 0，可以退出；紀錄轉給同名的虛擬成員
  perform public.leave_group('00000000-0000-4000-8000-000000000f01');
end $$;

-- ---------- 丙：認領小明，未結清不能退出 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
begin
  perform public.join_group('test-invite-token-0001', '00000000-0000-4000-8000-0000000000d2');

  assert exists (
    select 1 from public.expense_splits
    where expense_id = '00000000-0000-4000-8000-0000000000e1'
      and person_id = '00000000-0000-4000-8000-0000000000c2' and share = 33
  ), '小明的分攤應該轉給丙';
  assert exists (select 1 from public.activities where action = 'member_claimed'), '應有認領的動態';

  begin
    perform public.leave_group('00000000-0000-4000-8000-000000000f01');
    raise exception 'expected unsettled';
  exception when others then
    if sqlerrm <> 'unsettled' then raise; end if;
  end;
end $$;

-- ---------- 甲：確認乙退出後的紀錄、刪除帳款 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare
  replacement uuid;
  result jsonb;
begin
  select p.id into replacement
  from public.group_members gm join public.persons p on p.id = gm.person_id
  where gm.group_id = '00000000-0000-4000-8000-000000000f01' and p.user_id is null and p.display_name = '測試乙';
  assert replacement is not null, '乙應該被同名的虛擬成員取代';

  assert exists (
    select 1 from public.expense_splits
    where expense_id = '00000000-0000-4000-8000-0000000000e1' and person_id = replacement and share = 33
  ), '乙的分攤應該轉給虛擬成員';
  assert exists (
    select 1 from public.repayments where from_person_id = replacement and amount = 33
  ), '乙的還款應該轉給虛擬成員';
  assert exists (select 1 from public.activities where action = 'member_left'), '應有退出的動態';

  -- 同步結果包含帳款、分攤、還款、動態，以及已退出的乙（動態中會用到）
  result := public.sync_pull(null);
  assert jsonb_array_length(result->'expenses') = 1, '同步應有 1 筆帳款';
  assert jsonb_array_length(result->'expense_splits') = 3, '同步應有 3 筆分攤';
  assert jsonb_array_length(result->'repayments') = 1, '同步應有 1 筆還款';
  assert jsonb_array_length(result->'activities') >= 5, '同步應有動態';
  assert exists (
    select 1 from jsonb_array_elements(result->'persons') p
    where p->>'id' = '00000000-0000-4000-8000-0000000000b2'
  ), '同步應包含已退出的乙';

  perform public.delete_expense('00000000-0000-4000-8000-0000000000e1');
  perform public.delete_expense('00000000-0000-4000-8000-0000000000e1'); -- 重送不會出錯
  assert (select deleted_at from public.expenses where id = '00000000-0000-4000-8000-0000000000e1') is not null,
    '帳款應標記為已刪除';
  assert exists (
    select 1 from public.activities where action = 'expense_deleted' and diff->>'title' = '燒肉晚餐'
  ), '刪除動態應保留刪除前的內容';

  -- 刪除的帳款不能再編輯
  begin
    perform public.upsert_expense('{"id": "00000000-0000-4000-8000-0000000000e1",
      "group_id": "00000000-0000-4000-8000-000000000f01", "title": "x", "amount_original": 1,
      "currency": "TWD", "amount": 1, "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
      "occurred_at": "2027-01-01T00:00:00Z",
      "splits": [{"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 1}]}');
    raise exception 'expected deleted';
  exception when others then
    if sqlerrm <> 'deleted' then raise; end if;
  end;
end $$;

reset role;
select 'all_tests_passed' as result;
rollback;
