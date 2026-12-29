-- 封存與移除成員測試（SPEC 5.9、5.10、6.8）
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


-- 甲建立群組：甲、乙（真實）、小美（虛擬，有紀錄）、小明（虛擬，沒有紀錄）
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000a01';
begin
  perform public.create_group(g, '封存測試', 'TWD', 'test-invite-token-a001',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e2", "display_name": "小美"},
      {"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e3", "display_name": "小明"}]');

  -- 甲付 100，甲和小美各 50
  perform public.upsert_expense(jsonb_build_object(
    'id', '00000000-0000-4000-8000-00000000e001', 'group_id', g, 'title', '午餐',
    'amount_original', 100, 'currency', 'TWD', 'exchange_rate', 1, 'amount', 100,
    'payer_person_id', '00000000-0000-4000-8000-0000000000a2', 'occurred_at', now(),
    'splits', jsonb_build_array(
      jsonb_build_object('person_id', '00000000-0000-4000-8000-0000000000a2', 'share', 50),
      jsonb_build_object('person_id', '00000000-0000-4000-8000-0000000000e2', 'share', 50))));

  -- 未結清不能封存
  begin
    perform public.archive_group(g);
    raise exception 'expected group_unsettled';
  exception when others then
    if sqlerrm <> 'group_unsettled' then raise; end if;
  end;

  -- 小美未結清不能移除
  begin
    perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000e2');
    raise exception 'expected member_unsettled';
  exception when others then
    if sqlerrm <> 'member_unsettled' then raise; end if;
  end;

  -- 小明沒有紀錄，直接移除
  perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000e3');
  assert not exists (select 1 from public.group_members where group_id = g
    and person_id = '00000000-0000-4000-8000-0000000000e3'), '小明應被移除';

  -- 小美還款後結清
  perform public.upsert_repayment(jsonb_build_object(
    'id', '00000000-0000-4000-8000-000000000d01', 'group_id', g,
    'from_person_id', '00000000-0000-4000-8000-0000000000e2',
    'to_person_id', '00000000-0000-4000-8000-0000000000a2', 'amount', 50, 'occurred_at', now()));

  -- 小美有紀錄：標記已離開，紀錄保留
  perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000e2');
  assert (select left_at from public.group_members where group_id = g
    and person_id = '00000000-0000-4000-8000-0000000000e2') is not null, '小美應標記為已離開';

  -- 建立者也不能移除自己（要移除自己一律用退出群組，建立者只能刪除群組）
  begin
    perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000a2');
    raise exception 'expected use_leave_group';
  exception when others then
    if sqlerrm <> 'use_leave_group' then raise; end if;
  end;
end $$;

-- 乙不是建立者：可以移除別人（SPEC 5.9），但不能移除建立者或自己；也可以封存
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';

do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000a01';
begin
  begin
    perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000a2');
    raise exception 'expected cannot_remove_creator';
  exception when others then
    if sqlerrm <> 'cannot_remove_creator' then raise; end if;
  end;
  begin
    perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000b2');
    raise exception 'expected use_leave_group';
  exception when others then
    if sqlerrm <> 'use_leave_group' then raise; end if;
  end;

  -- 乙加入一位虛擬成員再把他移除：不是建立者也可以
  perform public.add_group_members(g,
    '[{"kind": "virtual", "person_id": "00000000-0000-4000-8000-0000000000e4", "display_name": "阿凱"}]');
  perform public.remove_group_member(g, '00000000-0000-4000-8000-0000000000e4');
  assert not exists (select 1 from public.group_members where group_id = g
    and person_id = '00000000-0000-4000-8000-0000000000e4' and left_at is null), '乙應該能移除別人';

  perform public.archive_group(g);
  perform public.archive_group(g); -- 重送
  assert (select archived_at from public.groups where id = g) is not null, '應已封存';
  assert (select count(*) from public.activities where group_id = g and action = 'group_archived') = 1,
    '重送不應重複記錄動態';

  -- 封存後不能記帳
  begin
    perform public.upsert_repayment(jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000d02', 'group_id', g,
      'from_person_id', '00000000-0000-4000-8000-0000000000b2',
      'to_person_id', '00000000-0000-4000-8000-0000000000a2', 'amount', 10, 'occurred_at', now()));
    raise exception 'expected archived';
  exception when others then
    if sqlerrm <> 'archived' then raise; end if;
  end;

  perform public.unarchive_group(g);
  assert (select archived_at from public.groups where id = g) is null, '應已解除封存';
end $$;

-- 甲移除乙（真實使用者）：乙看不到群組，群組裡留下同名虛擬成員
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
select public.remove_group_member('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-0000000000b2');

do $$
begin
  assert exists (
    select 1 from public.group_members gm join public.persons p on p.id = gm.person_id
    where gm.group_id = '00000000-0000-4000-8000-000000000a01' and p.user_id is null
      and p.display_name = '測試乙'
  ), '應留下同名虛擬成員「測試乙」';
end $$;

set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
begin
  assert not exists (select 1 from public.groups where id = '00000000-0000-4000-8000-000000000a01'),
    '乙被移除後不應看到群組';
end $$;

-- 家庭模式：甲家（甲、乙）開啟後，家庭內部未結清也算結清
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

do $$
declare
  g uuid := '00000000-0000-4000-8000-000000000a02';
begin
  perform public.create_family('00000000-0000-4000-8000-0000000000f1', '甲家');
  perform public.add_family_member('00000000-0000-4000-8000-0000000000f1',
    '{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}');
  perform public.create_group(g, '家庭封存', 'TWD', 'test-invite-token-a002',
    '[{"kind": "existing", "person_id": "00000000-0000-4000-8000-0000000000b2"}]');
  -- 甲付 100，乙分攤 100：乙欠甲 100，但兩人同家庭
  perform public.upsert_expense(jsonb_build_object(
    'id', '00000000-0000-4000-8000-00000000e002', 'group_id', g, 'title', '晚餐',
    'amount_original', 100, 'currency', 'TWD', 'exchange_rate', 1, 'amount', 100,
    'payer_person_id', '00000000-0000-4000-8000-0000000000a2', 'occurred_at', now(),
    'splits', jsonb_build_array(
      jsonb_build_object('person_id', '00000000-0000-4000-8000-0000000000b2', 'share', 100))));

  begin
    perform public.archive_group(g);
    raise exception 'expected group_unsettled';
  exception when others then
    if sqlerrm <> 'group_unsettled' then raise; end if;
  end;

  perform public.set_group_family(g, '00000000-0000-4000-8000-0000000000f1', true, null);
  perform public.archive_group(g);
  assert (select archived_at from public.groups where id = g) is not null, '家庭模式下應可封存';
end $$;

select 'all_tests_passed' as result;
rollback;
