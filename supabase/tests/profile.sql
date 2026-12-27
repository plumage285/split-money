-- 個人資料與朋友測試（SPEC 5.10 ~ 5.12）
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


set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.update_profile('  新名字  ', null);
  assert (select display_name from public.profiles where id = '00000000-0000-4000-8000-0000000000a1') = '新名字',
    '名稱應去掉前後空白';

  -- 和別人重名（不分大小寫）
  begin
    perform public.update_profile('測試乙', null);
    raise exception 'expected name_taken';
  exception when others then
    if sqlerrm <> 'name_taken' then raise; end if;
  end;

  -- 只能用自己資料夾的大頭貼
  begin
    perform public.update_profile('新名字',
      'https://x.supabase.co/storage/v1/object/public/avatars/00000000-0000-4000-8000-0000000000b1/a.jpg');
    raise exception 'expected invalid_avatar';
  exception when others then
    if sqlerrm <> 'invalid_avatar' then raise; end if;
  end;
  perform public.update_profile('新名字',
    'https://x.supabase.co/storage/v1/object/public/avatars/00000000-0000-4000-8000-0000000000a1/a.jpg');

  -- 不能直接改 profiles（例如自己設成 admin）
  begin
    update public.profiles set is_admin = true where id = '00000000-0000-4000-8000-0000000000a1';
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 乙的家庭有虛擬成員小寶；甲和乙同群組，甲應該看得到小寶（朋友頁）
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
begin
  perform public.create_family('00000000-0000-4000-8000-0000000000f1', '乙家');
  perform public.add_family_member('00000000-0000-4000-8000-0000000000f1',
    '{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "小寶"}');
  perform public.create_group('00000000-0000-4000-8000-000000000b01', '朋友測試', 'TWD', 'test-invite-token-b001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000a2"}]');
end $$;

set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
begin
  assert exists (select 1 from public.persons where id = '00000000-0000-4000-8000-0000000000d2'),
    '甲應看得到乙的家人小寶';
  assert exists (
    select 1 from jsonb_array_elements(public.sync_pull(null)->'persons') p
    where p->>'id' = '00000000-0000-4000-8000-0000000000d2'
  ), '同步應包含小寶';
end $$;

-- 丙和乙沒有同群組，看不到小寶
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';
do $$
begin
  assert not exists (select 1 from public.persons where id = '00000000-0000-4000-8000-0000000000d2'),
    '丙不應看到小寶';
end $$;

select 'all_tests_passed' as result;
rollback;
