-- 管理後台測試（SPEC 3.4）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-c@test.invalid');

insert into public.profiles (id, display_name, is_admin) values
  ('00000000-0000-4000-8000-0000000000a1', '測試管理員', true),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙', false),
  ('00000000-0000-4000-8000-0000000000c1', '測試丙', false);

insert into public.persons (id, user_id, created_by) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1');

set local role authenticated;

-- 乙建立一個群組；一般人不能用後台
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
begin
  perform public.create_group('00000000-0000-4000-8000-000000000f01', '乙的群組', 'TWD', 'test-invite-token-adm1',
    '[{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "阿公"}]');
  begin
    perform public.admin_overview();
    raise exception 'expected not_admin';
  exception when others then
    if sqlerrm <> 'not_admin' then raise; end if;
  end;
  begin
    perform public.admin_create_family('00000000-0000-4000-8000-0000000000f2', '偷建的家',
      '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}');
    raise exception 'expected not_admin on create';
  exception when others then
    if sqlerrm <> 'not_admin' then raise; end if;
  end;
end $$;

-- 管理員：看得到別人的群組和所有使用者，可以幫別人建立、修改、刪除家庭
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
declare
  o jsonb;
begin
  o := public.admin_overview();
  assert exists (select 1 from jsonb_array_elements(o->'groups') g where g->>'name' = '乙的群組'),
    '管理員應看到別人的群組';
  assert (select count(*) from jsonb_array_elements(o->'users') u
    where u->>'display_name' in ('測試管理員', '測試乙', '測試丙')) = 3, '管理員應看到所有使用者';
  assert not exists (select 1 from jsonb_array_elements(o->'users') u where u ? 'email'), '不應回傳 email';

  -- 幫乙建立家庭，乙是戶長
  perform public.admin_create_family('00000000-0000-4000-8000-0000000000f2', '乙家',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}');
  perform public.admin_create_family('00000000-0000-4000-8000-0000000000f2', '乙家',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}'); -- 重送
  -- 管理員不是這個家庭的成員，資料表的 RLS 看不到，所以用後台總覽檢查
  o := public.admin_overview();
  assert (select f->>'head_person_id' from jsonb_array_elements(o->'families') f
    where f->>'id' = '00000000-0000-4000-8000-0000000000f2')
    = '00000000-0000-4000-8000-0000000000b2', '戶長應是乙';

  -- 已經在家庭的人不能再當新家庭的戶長
  begin
    perform public.admin_create_family('00000000-0000-4000-8000-0000000000f3', '重複',
      '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}');
    raise exception 'expected already_in_family';
  exception when others then
    if sqlerrm <> 'already_in_family' then raise; end if;
  end;

  -- 不在這個家庭的管理員也能改名、加成員、換戶長
  perform public.rename_family('00000000-0000-4000-8000-0000000000f2', '乙丙家');
  perform public.add_family_member('00000000-0000-4000-8000-0000000000f2',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}');
  perform public.set_family_head('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c2');
  o := public.admin_overview();
  assert (select jsonb_array_length(f->'members') from jsonb_array_elements(o->'families') f
    where f->>'name' = '乙丙家') = 2, '家庭應有 2 位成員';

  perform public.admin_delete_family('00000000-0000-4000-8000-0000000000f2');
  perform public.admin_delete_family('00000000-0000-4000-8000-0000000000f2'); -- 重送

  -- 全部都是虛擬成員的家庭：新增一位虛擬戶長，再加入群組裡已有的虛擬成員
  o := public.admin_overview();
  assert exists (select 1 from jsonb_array_elements(o->'virtual_persons') v
    where v->>'display_name' = '阿公' and v->'groups' ? '乙的群組'), '總覽應列出虛擬成員和所在群組';
  perform public.admin_create_family('00000000-0000-4000-8000-0000000000f4', '阿公阿嬤',
    '{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e2", "display_name": "阿嬤"}');
  perform public.add_family_member('00000000-0000-4000-8000-0000000000f4',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000d2"}');
  o := public.admin_overview();
  assert (select f->>'head_person_id' from jsonb_array_elements(o->'families') f
    where f->>'id' = '00000000-0000-4000-8000-0000000000f4') = '00000000-0000-4000-8000-0000000000e2',
    '虛擬成員應可以當戶長';
  assert (select jsonb_array_length(f->'members') from jsonb_array_elements(o->'families') f
    where f->>'id' = '00000000-0000-4000-8000-0000000000f4') = 2, '全虛擬家庭應有 2 位成員';
end $$;

reset role;
do $$
begin
  assert not exists (select 1 from public.families where id = '00000000-0000-4000-8000-0000000000f2'), '家庭應已刪除';
  assert not exists (select 1 from public.family_members where family_id = '00000000-0000-4000-8000-0000000000f2'),
    '成員應一起刪除';
end $$;

select 'all_tests_passed' as result;
rollback;
