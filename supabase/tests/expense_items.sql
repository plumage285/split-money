-- 品項清單與分攤方式測試（SPEC 5.6.3）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-d@test.invalid');

insert into public.profiles (id, display_name) values
  ('00000000-0000-4000-8000-0000000000a1', '測試甲'),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙'),
  ('00000000-0000-4000-8000-0000000000d1', '測試丁');

insert into public.persons (id, user_id, created_by) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d1');

set local role authenticated;

-- 甲建立群組：甲、乙、小美（虛擬）。超市 300：甲付，洗面乳 100 給乙，牛奶 140 大家分，差額 60 依比例
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare
  base jsonb := '{
    "id": "00000000-0000-4000-8000-0000000000e1",
    "group_id": "00000000-0000-4000-8000-000000000f01",
    "title": "超市", "category": "shopping",
    "amount_original": 300, "currency": "TWD", "exchange_rate": 1, "amount": 300,
    "payer_person_id": "00000000-0000-4000-8000-0000000000a2",
    "occurred_at": "2027-01-01T12:00:00Z",
    "splits": [
      {"person_id": "00000000-0000-4000-8000-0000000000a2", "share": 56},
      {"person_id": "00000000-0000-4000-8000-0000000000b2", "share": 188},
      {"person_id": "00000000-0000-4000-8000-0000000000e5", "share": 56}
    ]}';
  good_items jsonb := '[
    {"name": "洗顔フォーム", "translation": "洗面乳", "amount": 100, "people": ["00000000-0000-4000-8000-0000000000b2"]},
    {"name": "牛奶", "translation": null, "amount": 140, "people": null}
  ]';
  good_detail jsonb := '{"mode": "items", "diff": "proportional", "shared": [
    "00000000-0000-4000-8000-0000000000a2", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000e5"]}';
  bad text;
  cases jsonb;
  c jsonb;
begin
  perform public.create_group('00000000-0000-4000-8000-000000000f01', '品項測試', 'TWD', 'test-invite-token-i001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e5", "display_name": "小美"}]');

  perform public.upsert_expense(base || jsonb_build_object('items', good_items, 'split_detail', good_detail));
  assert (select jsonb_array_length(items) from public.expenses where id = '00000000-0000-4000-8000-0000000000e1') = 2,
    '應存下品項';
  assert (select split_detail->>'mode' from public.expenses where id = '00000000-0000-4000-8000-0000000000e1') = 'items',
    '應存下分攤方式';
  assert (select jsonb_array_length(e->'items') from jsonb_array_elements(public.sync_pull(null)->'expenses') e
    where e->>'id' = '00000000-0000-4000-8000-0000000000e1') = 2, '同步應帶品項';

  -- 不合格的品項或分攤方式都要擋下
  cases := jsonb_build_array(
    jsonb_build_object('want', 'invalid_items', 'items',
      '[{"name": "外人的東西", "amount": 10, "people": ["00000000-0000-4000-8000-0000000000d2"]}]'::jsonb),
    jsonb_build_object('want', 'invalid_items', 'items', '[{"name": "   ", "amount": 10}]'::jsonb),
    jsonb_build_object('want', 'invalid_items', 'items', '[{"name": "免費", "amount": 0}]'::jsonb),
    jsonb_build_object('want', 'invalid_items', 'items', '{"name": "不是陣列"}'::jsonb),
    jsonb_build_object('want', 'invalid_items', 'items',
      (select jsonb_agg(jsonb_build_object('name', 'x', 'amount', 1)) from generate_series(1, 41))),
    jsonb_build_object('want', 'invalid_split_detail', 'split_detail', good_detail),
    jsonb_build_object('want', 'invalid_split_detail', 'items', good_items, 'split_detail',
      '{"mode": "items", "diff": "random", "shared": []}'::jsonb),
    jsonb_build_object('want', 'invalid_split_detail', 'split_detail',
      '{"mode": "custom", "amounts": {"00000000-0000-4000-8000-0000000000d2": 300}}'::jsonb),
    jsonb_build_object('want', 'invalid_split_detail', 'split_detail',
      '{"mode": "custom", "amounts": {"00000000-0000-4000-8000-0000000000a2": -1}}'::jsonb),
    jsonb_build_object('want', 'invalid_split_detail', 'split_detail', '{"mode": "ratio"}'::jsonb)
  );
  for c in select * from jsonb_array_elements(cases) loop
    begin
      perform public.upsert_expense(base || (c - 'want'));
      raise exception 'expected %', c->>'want';
    exception when others then
      if sqlerrm <> c->>'want' then raise exception '% 應回 %，實際是 %', c - 'want', c->>'want', sqlerrm; end if;
    end;
  end loop;

  -- 每人自訂金額
  perform public.upsert_expense(base || jsonb_build_object('items', null, 'split_detail',
    '{"mode": "custom", "amounts": {"00000000-0000-4000-8000-0000000000a2": 56, "00000000-0000-4000-8000-0000000000b2": 188, "00000000-0000-4000-8000-0000000000e5": 56}}'::jsonb));
  assert (select items is null and split_detail->>'mode' = 'custom' from public.expenses
    where id = '00000000-0000-4000-8000-0000000000e1'), '改成自訂金額應清掉品項';

  -- 空的品項清單存成 null；改回均分清掉分攤方式
  perform public.upsert_expense(base || jsonb_build_object('items', '[]'::jsonb));
  assert (select items is null and split_detail is null from public.expenses
    where id = '00000000-0000-4000-8000-0000000000e1'), '均分時兩個欄位都是 null';

  perform public.upsert_expense(base || jsonb_build_object('items', good_items, 'split_detail', good_detail));
end $$;

-- 小美被丁認領時，品項和分攤方式裡的人也要換成丁
reset role;
do $$
begin
  insert into public.group_members (group_id, person_id)
  values ('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000d2');
  perform public._reassign_records('00000000-0000-4000-8000-0000000000e5', '00000000-0000-4000-8000-0000000000d2',
    '00000000-0000-4000-8000-000000000f01');
  assert (select split_detail->'shared' ? '00000000-0000-4000-8000-0000000000d2'
    and not split_detail->'shared' ? '00000000-0000-4000-8000-0000000000e5'
    from public.expenses where id = '00000000-0000-4000-8000-0000000000e1'), '大家分的人應換成丁';
  assert (select share from public.expense_splits where expense_id = '00000000-0000-4000-8000-0000000000e1'
    and person_id = '00000000-0000-4000-8000-0000000000d2') = 56, '份額應一起轉給丁';
end $$;
set local role authenticated;

select 'all_tests_passed' as result;
rollback;
