-- 家庭測試（SPEC 5.9、5.11、6.4）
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

-- ---------- 甲：建立家庭，加入乙和虛擬成員「小寶」 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
begin
  perform public.create_family('00000000-0000-4000-8000-0000000000f1', '甲家');
  perform public.create_family('00000000-0000-4000-8000-0000000000f1', '甲家'); -- 重送

  begin
    perform public.create_family('00000000-0000-4000-8000-0000000000f2', '另一個家');
    raise exception 'expected already_in_family';
  exception when others then
    if sqlerrm <> 'already_in_family' then raise; end if;
  end;

  perform public.add_family_member('00000000-0000-4000-8000-0000000000f1',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}');
  perform public.add_family_member('00000000-0000-4000-8000-0000000000f1',
    '{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000d2", "display_name": "小寶"}');

  assert (select count(*) from public.family_members
    where family_id = '00000000-0000-4000-8000-0000000000f1') = 3, '家庭應有 3 位成員';

  -- 搜尋時同家庭的排最前面，虛擬成員小寶也搜得到
  assert (select same_family from public.search_people('測試乙') limit 1), '乙應標記為同家庭';
  assert exists (select 1 from public.search_people('小寶') where same_family and is_virtual),
    '應搜尋到家庭裡的虛擬成員小寶';

  -- 建立群組：甲、乙、小寶、丙
  perform public.create_group(
    '00000000-0000-4000-8000-000000000f01', '測試群組', 'TWD', 'test-invite-token-0001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000d2"},
      {"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}]'
  );

  perform public.set_group_family('00000000-0000-4000-8000-000000000f01',
    '00000000-0000-4000-8000-0000000000f1', true, '00000000-0000-4000-8000-0000000000b2');
  assert exists (select 1 from public.activities where action = 'family_mode_on'), '應有開啟家庭模式的動態';

  -- 戶長必須是家庭成員且在群組中
  begin
    perform public.set_group_family('00000000-0000-4000-8000-000000000f01',
      '00000000-0000-4000-8000-0000000000f1', true, '00000000-0000-4000-8000-0000000000c2');
    raise exception 'expected invalid_head';
  exception when others then
    if sqlerrm <> 'invalid_head' then raise; end if;
  end;

  assert jsonb_array_length(public.sync_pull(null)->'family_members') = 3, '同步應包含家庭成員';

  -- 第二個群組只有甲和小寶，用來測試認領
  perform public.create_group(
    '00000000-0000-4000-8000-000000000f02', '第二個群組', 'TWD', 'test-invite-token-0002',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000d2"}]'
  );
end $$;

-- ---------- 丙：不是家庭成員 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000c1", "role": "authenticated"}';

do $$
begin
  -- 同群組看得到家庭（結算需要）；不能改家庭本身，但可以改這個群組的家庭模式（SPEC 5.9）
  assert exists (select 1 from public.families where id = '00000000-0000-4000-8000-0000000000f1'),
    '同群組的丙應看得到甲家';

  -- 丙幫甲家把群組內戶長改成甲，再改回乙
  perform public.set_group_family('00000000-0000-4000-8000-000000000f01',
    '00000000-0000-4000-8000-0000000000f1', true, '00000000-0000-4000-8000-0000000000a2');
  assert (select head_person_id from public.group_family_settings
    where group_id = '00000000-0000-4000-8000-000000000f01') = '00000000-0000-4000-8000-0000000000a2',
    '群組成員應該能幫別的家庭改群組內戶長';
  perform public.set_group_family('00000000-0000-4000-8000-000000000f01',
    '00000000-0000-4000-8000-0000000000f1', true, '00000000-0000-4000-8000-0000000000b2');

  -- 戶長還是要是那個家庭的人
  begin
    perform public.set_group_family('00000000-0000-4000-8000-000000000f01',
      '00000000-0000-4000-8000-0000000000f1', true, '00000000-0000-4000-8000-0000000000c2');
    raise exception 'expected invalid_head';
  exception when others then
    if sqlerrm <> 'invalid_head' then raise; end if;
  end;

  -- 不是群組成員不能設定
  begin
    perform public.set_group_family('00000000-0000-4000-8000-000000000f02',
      '00000000-0000-4000-8000-0000000000f1', true, null);
    raise exception 'expected not_a_member';
  exception when others then
    if sqlerrm <> 'not_a_member' then raise; end if;
  end;

  begin
    perform public.add_family_member('00000000-0000-4000-8000-0000000000f1',
      '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000c2"}');
    raise exception 'expected not_family_member';
  exception when others then
    if sqlerrm <> 'not_family_member' then raise; end if;
  end;

  -- 丙自己建家庭，再試著加入已經在甲家的乙
  perform public.create_family('00000000-0000-4000-8000-0000000000f2', '丙家');
  begin
    perform public.add_family_member('00000000-0000-4000-8000-0000000000f2',
      '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}');
    raise exception 'expected already_in_family';
  exception when others then
    if sqlerrm <> 'already_in_family' then raise; end if;
  end;

  -- 已經在別的家庭，不能認領甲家的小寶
  begin
    perform public.join_group('test-invite-token-0002', '00000000-0000-4000-8000-0000000000d2');
    raise exception 'expected claimant_in_other_family';
  exception when others then
    if sqlerrm <> 'claimant_in_other_family' then raise; end if;
  end;
end $$;

-- ---------- 乙：移除戶長後改由下一位擔任；最後一人離開就刪除家庭 ----------
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
begin
  perform public.remove_family_member('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000a2');
  assert (select head_person_id from public.families where id = '00000000-0000-4000-8000-0000000000f1')
    = '00000000-0000-4000-8000-0000000000b2', '甲離開後，戶長應改由真實使用者乙擔任';

  perform public.remove_family_member('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000b2');
  -- 乙離開後只剩虛擬成員小寶，戶長改由小寶擔任
  assert (select head_person_id from public.families where id = '00000000-0000-4000-8000-0000000000f1')
    = '00000000-0000-4000-8000-0000000000d2', '只剩小寶時由小寶擔任戶長';
end $$;

reset role;

do $$
begin
  -- 群組裡戶長設定是乙，乙離開家庭後應清掉
  assert (select head_person_id from public.group_family_settings
    where group_id = '00000000-0000-4000-8000-000000000f01') is null, '乙離開家庭後群組戶長設定應清空';
end $$;

select 'all_tests_passed' as result;
rollback;
