-- 群組外觀測試：顏色與背景圖案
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

-- 甲建立兩個群組：一個用預設外觀，一個指定外觀；乙是成員
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.create_group('00000000-0000-4000-8000-000000000a01', '預設外觀', 'TWD', 'test-invite-token-b001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}]');
  assert (select color from public.groups where id = '00000000-0000-4000-8000-000000000a01') = 'orange', '預設顏色應為 orange';
  assert (select pattern from public.groups where id = '00000000-0000-4000-8000-000000000a01') = 'plane', '預設圖案應為 plane';

  perform public.create_group('00000000-0000-4000-8000-000000000a02', '露營', 'TWD', 'test-invite-token-b002',
    '[]', 'teal', 'tent');
  assert (select color || '/' || pattern from public.groups where id = '00000000-0000-4000-8000-000000000a02') = 'teal/tent',
    '建立時應可指定外觀';
end $$;

-- 一般成員（乙）可以修改外觀，並留下動態
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000a01';
begin
  perform public.set_group_appearance(g, 'blue', 'car');
  assert (select color || '/' || pattern from public.groups where id = g) = 'blue/car', '成員應可修改外觀';
  assert (select count(*) from public.activities where group_id = g and action = 'appearance_changed') = 1,
    '修改外觀應留下動態';

  -- 沒有變更不重複記錄
  perform public.set_group_appearance(g, 'blue', 'car');
  assert (select count(*) from public.activities where group_id = g and action = 'appearance_changed') = 1,
    '沒有變更不應記錄動態';

  begin
    perform public.set_group_appearance(g, 'red', 'car');
    raise exception 'expected invalid_appearance';
  exception when others then
    if sqlerrm <> 'invalid_appearance' then raise; end if;
  end;
end $$;

-- 非成員（丙）不能修改
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
begin
  perform public.set_group_appearance('00000000-0000-4000-8000-000000000a01', 'pink', 'none');
  raise exception 'expected not_a_member';
exception when others then
  if sqlerrm <> 'not_a_member' then raise; end if;
end $$;

select 'all_tests_passed' as result;
rollback;
