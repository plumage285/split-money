-- 群組權限測試（SPEC 10）
-- 執行：npm run test:db
-- 全部在一個交易中執行，最後 rollback，不會在資料庫留下任何資料。
-- 任何一項失敗都會中止並顯示錯誤；最後輸出 all_tests_passed 代表全部通過。

begin;

-- ---------- 測試資料：甲、乙、丙三位使用者 ----------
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

-- ---------- 甲建立群組：加入乙，和虛擬成員「小明」 ----------
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.create_group(
    '00000000-0000-4000-8000-000000000f01',
    '測試群組', 'TWD', 'test-invite-token-0001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "小明"}]'
  );
end $$;

do $$
declare n int;
begin
  -- 重送同一個 create_group 不會出錯（離線佇列可能重送）
  perform public.create_group(
    '00000000-0000-4000-8000-000000000f01',
    '測試群組', 'TWD', 'test-invite-token-0001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "小明"}]'
  );

  select count(*) into n from public.group_members where group_id = '00000000-0000-4000-8000-000000000f01';
  assert n = 3, format('甲應該看到 3 位成員，實際 %s', n);

  -- 同群組不能重名
  begin
    perform public.add_group_members('00000000-0000-4000-8000-000000000f01',
      '[{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e2", "display_name": " 小明 "}]');
    raise exception 'expected duplicate_name';
  exception when others then
    if sqlerrm <> 'duplicate_name' then raise; end if;
  end;

  -- 不能直接寫資料表
  begin
    insert into public.groups (id, name, creator_person_id, invite_token)
    values (gen_random_uuid(), 'x', '00000000-0000-4000-8000-0000000000a2', 'test-invite-token-0002');
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;

  -- 不能把自己改成 admin
  begin
    update public.profiles set is_admin = true where id = auth.uid();
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;

  -- 可以改自己的名稱，但名稱不能和別人重複
  update public.profiles set display_name = '測試甲改' where id = auth.uid();
  begin
    update public.profiles set display_name = '測試乙' where id = auth.uid();
    raise exception 'expected unique violation';
  exception when unique_violation then null;
  end;

  -- 改不到別人的資料（RLS 讓這行影響 0 列）
  update public.profiles set display_name = '被改了' where id = '00000000-0000-4000-8000-0000000000b1';
  assert not exists (select 1 from public.profiles where display_name = '被改了'), '不應該改到乙的名稱';
end $$;

-- ---------- 乙：被加入的成員看得到群組 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
declare n int;
begin
  select count(*) into n from public.groups where id = '00000000-0000-4000-8000-000000000f01';
  assert n = 1, '乙應該看得到群組';
  assert (public.sync_pull(null)->'group_ids') ? '00000000-0000-4000-8000-000000000f01', '乙的同步結果應包含群組';
end $$;

-- ---------- 丙：不是成員，什麼都看不到 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
declare n int; result jsonb;
begin
  select count(*) into n from public.groups where id = '00000000-0000-4000-8000-000000000f01';
  assert n = 0, '丙不應該看到群組';
  select count(*) into n from public.group_members where group_id = '00000000-0000-4000-8000-000000000f01';
  assert n = 0, '丙不應該看到成員';
  select count(*) into n from public.persons where id = '00000000-0000-4000-8000-0000000000d2';
  assert n = 0, '丙不應該看到虛擬成員小明';

  result := public.sync_pull(null);
  assert jsonb_array_length(result->'group_ids') = 0, '丙的同步結果不應有群組';
  assert jsonb_array_length(result->'groups') = 0, '丙的同步結果不應有群組資料';

  begin
    perform public.add_group_members('00000000-0000-4000-8000-000000000f01',
      '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}]');
    raise exception 'expected not_a_member';
  exception when others then
    if sqlerrm <> 'not_a_member' then raise; end if;
  end;

  begin
    perform public.regenerate_invite('00000000-0000-4000-8000-000000000f01', 'stolen-invite-token-01');
    raise exception 'expected not_a_member';
  exception when others then
    if sqlerrm <> 'not_a_member' then raise; end if;
  end;

  -- 搜尋看不到別人群組裡的虛擬成員
  assert not exists (select 1 from public.search_people('小明')), '丙不應搜尋到小明';

  -- 錯的邀請碼
  begin
    perform public.get_invite('wrong-token-000000000');
    raise exception 'expected invalid_invite';
  exception when others then
    if sqlerrm <> 'invalid_invite' then raise; end if;
  end;

  -- ---------- 丙用邀請連結加入並認領小明 ----------
  result := public.get_invite('test-invite-token-0001');
  assert result->>'already_member' = 'false', '丙還不是成員';
  assert jsonb_array_length(result->'members') = 3, '邀請頁應列出 3 位成員';

  -- 不能認領真實使用者
  begin
    perform public.join_group('test-invite-token-0001', '00000000-0000-4000-8000-0000000000b2');
    raise exception 'expected invalid_claim';
  exception when others then
    if sqlerrm <> 'invalid_claim' then raise; end if;
  end;

  perform public.join_group('test-invite-token-0001', '00000000-0000-4000-8000-0000000000d2');
  -- 重送不會出錯
  perform public.join_group('test-invite-token-0001', '00000000-0000-4000-8000-0000000000d2');

  select count(*) into n from public.groups where id = '00000000-0000-4000-8000-000000000f01';
  assert n = 1, '丙加入後應該看得到群組';
  select count(*) into n from public.group_members
  where group_id = '00000000-0000-4000-8000-000000000f01'
    and person_id = '00000000-0000-4000-8000-0000000000c2';
  assert n = 1, '丙應該取代小明成為成員';
  select count(*) into n from public.group_members
  where group_id = '00000000-0000-4000-8000-000000000f01';
  assert n = 3, format('認領後仍是 3 位成員，實際 %s', n);
end $$;

-- ---------- 甲：小明已被認領，搜尋得到丙 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  assert exists (
    select 1 from public.search_people('測試丙') where shared_group and not is_virtual
  ), '甲應搜尋到丙，且標記為曾同群組';
  assert not exists (select 1 from public.search_people('小明')), '已被認領的小明不應再出現在搜尋中';
  assert not exists (select 1 from public.search_people('測試甲')), '搜尋結果不應包含自己';
  assert (select merged_into from public.persons where id = '00000000-0000-4000-8000-0000000000d2')
    = '00000000-0000-4000-8000-0000000000c2', '小明應指向丙';
end $$;

-- ---------- 改名、退出、刪除 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
begin
  -- 任何成員都能改名
  perform public.rename_group('00000000-0000-4000-8000-000000000f01', '  改過的名字 ');
  assert (select name from public.groups where id = '00000000-0000-4000-8000-000000000f01') = '改過的名字',
    '乙應該能改名';

  -- 只有建立者能刪除
  begin
    perform public.delete_group('00000000-0000-4000-8000-000000000f01');
    raise exception 'expected not_creator';
  exception when others then
    if sqlerrm <> 'not_creator' then raise; end if;
  end;
end $$;

set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
begin
  perform public.leave_group('00000000-0000-4000-8000-000000000f01');
  perform public.leave_group('00000000-0000-4000-8000-000000000f01'); -- 重送不會出錯
  assert not exists (select 1 from public.groups where id = '00000000-0000-4000-8000-000000000f01'),
    '丙退出後不應該看到群組';
end $$;

set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare n int;
begin
  -- 丙退出後，由同名的虛擬成員取代
  select count(*) into n
  from public.group_members gm join public.persons p on p.id = gm.person_id
  where gm.group_id = '00000000-0000-4000-8000-000000000f01'
    and p.user_id is null and p.display_name = '測試丙';
  assert n = 1, '丙應該被同名的虛擬成員取代';

  -- 建立者不能退出
  begin
    perform public.leave_group('00000000-0000-4000-8000-000000000f01');
    raise exception 'expected creator_cannot_leave';
  exception when others then
    if sqlerrm <> 'creator_cannot_leave' then raise; end if;
  end;

  perform public.delete_group('00000000-0000-4000-8000-000000000f01');
  perform public.delete_group('00000000-0000-4000-8000-000000000f01'); -- 重送不會出錯
  assert not exists (select 1 from public.groups where id = '00000000-0000-4000-8000-000000000f01'),
    '群組應該已刪除';
end $$;

-- ---------- 未登入：什麼都讀不到 ----------
reset role;
set local role anon;
set local request.jwt.claims = '{"role": "anon"}';

do $$
begin
  begin
    perform 1 from public.profiles;
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sync_pull(null);
    raise exception 'expected permission denied';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select 'all_tests_passed' as result;
rollback;
