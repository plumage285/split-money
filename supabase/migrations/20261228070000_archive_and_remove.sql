-- 階段 7：封存、解除封存、建立者移除成員（SPEC 5.9、5.10、6.8）

-- 群組是否已結清：每個結算單位的淨額都是 0。
-- 開啟家庭模式的家庭算一個單位，家庭內部和戶長之間的金額不需要記錄還款。
create function public._group_settled(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select person_id from public.group_members where group_id = p_group_id
    union
    select payer_person_id from public.expenses where group_id = p_group_id and deleted_at is null
    union
    select s.person_id from public.expense_splits s
      join public.expenses e on e.id = s.expense_id
      where e.group_id = p_group_id and e.deleted_at is null
    union
    select from_person_id from public.repayments where group_id = p_group_id and deleted_at is null
    union
    select to_person_id from public.repayments where group_id = p_group_id and deleted_at is null
  ),
  units as (
    select
      coalesce(
        (select fm.family_id::text
         from public.family_members fm
         join public.group_family_settings gfs
           on gfs.family_id = fm.family_id and gfs.group_id = p_group_id and gfs.enabled
         where fm.person_id = people.person_id),
        people.person_id::text
      ) as unit,
      public._member_balance(p_group_id, people.person_id) as balance
    from people
  )
  select not exists (select 1 from units group by unit having sum(balance) <> 0)
$$;

revoke execute on function public._group_settled(uuid) from public, anon, authenticated;

create function public.archive_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) and not public.is_admin() then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.groups where id = p_group_id and archived_at is not null) then
    return; -- 重送
  end if;
  if not public._group_settled(p_group_id) and not public.is_admin() then
    raise exception 'group_unsettled' using errcode = 'P0001';
  end if;
  update public.groups set archived_at = now() where id = p_group_id;
  perform public._log(p_group_id, 'group_archived', p_group_id, '{}'::jsonb);
end
$$;

create function public.unarchive_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) and not public.is_admin() then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.groups where id = p_group_id and archived_at is null) then
    return; -- 重送
  end if;
  update public.groups set archived_at = null where id = p_group_id;
  perform public._log(p_group_id, 'group_unarchived', p_group_id, '{}'::jsonb);
end
$$;

-- 建立者移除成員（SPEC 5.10）：該成員淨額要是 0。
-- 真實使用者：紀錄轉給同名的虛擬成員，對方就看不到這個群組。
-- 虛擬成員：沒有紀錄就直接移除；有紀錄就標記為已離開，紀錄照舊顯示。
create function public.remove_group_member(p_group_id uuid, p_person_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid := public.resolve_person(p_person_id);
  target_user uuid;
  target_name text;
  replacement uuid;
  has_records boolean;
begin
  perform public._assert_editable(p_group_id);
  if not exists (
    select 1 from public.groups where id = p_group_id and creator_person_id = public.my_person_id()
  ) and not public.is_admin() then
    raise exception 'not_creator' using errcode = 'P0001';
  end if;
  if not public._is_active_member(p_group_id, target) then
    return; -- 重送
  end if;
  if exists (select 1 from public.groups where id = p_group_id and creator_person_id = target) then
    raise exception 'cannot_remove_creator' using errcode = 'P0001';
  end if;
  if public._member_balance(p_group_id, target) <> 0 then
    raise exception 'member_unsettled' using errcode = 'P0001';
  end if;

  select user_id into target_user from public.persons where id = target;
  target_name := public.person_name(target);

  update public.group_family_settings set head_person_id = null
  where group_id = p_group_id and head_person_id = target;

  if target_user is not null then
    insert into public.persons (display_name, created_by)
    values (target_name, auth.uid())
    returning id into replacement;
    perform public._reassign_records(target, replacement, p_group_id);
    update public.group_members set person_id = replacement
    where group_id = p_group_id and person_id = target;
  else
    select exists (select 1 from public.expenses where group_id = p_group_id and payer_person_id = target)
      or exists (select 1 from public.expense_splits s join public.expenses e on e.id = s.expense_id
                 where e.group_id = p_group_id and s.person_id = target)
      or exists (select 1 from public.repayments where group_id = p_group_id
                 and target in (from_person_id, to_person_id))
    into has_records;
    if has_records then
      update public.group_members set left_at = now()
      where group_id = p_group_id and person_id = target;
    else
      delete from public.group_members where group_id = p_group_id and person_id = target;
    end if;
  end if;

  update public.groups set updated_at = now() where id = p_group_id;
  perform public._log(p_group_id, 'member_removed', target, jsonb_build_object('name', target_name));
end
$$;

revoke execute on function public.archive_group(uuid) from public, anon;
revoke execute on function public.unarchive_group(uuid) from public, anon;
revoke execute on function public.remove_group_member(uuid, uuid) from public, anon;
grant execute on function public.archive_group(uuid) to authenticated;
grant execute on function public.unarchive_group(uuid) to authenticated;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;

-- 同步：成員名單改成完整回傳
create or replace function public.sync_pull(p_since timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  since timestamptz := coalesce(p_since, '-infinity'::timestamptz);
  my_groups uuid[];
  my_family uuid := public.my_family_id();
  visible_families uuid[];
  member_rows jsonb;
  activity_rows jsonb;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(group_id), '{}') into my_groups
  from public.group_members where person_id = me and left_at is null;

  select coalesce(array_agg(distinct fm.family_id), '{}') into visible_families
  from public.family_members fm
  where fm.family_id = my_family
    or fm.person_id in (
      select gm.person_id from public.group_members gm
      where gm.group_id = any (my_groups) and gm.left_at is null
    );

  select coalesce(jsonb_agg(to_jsonb(gm)), '[]'::jsonb) into member_rows
  from public.group_members gm
  where gm.group_id = any (my_groups) and gm.updated_at > since;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at), '[]'::jsonb) into activity_rows
  from public.activities a
  where a.group_id = any (my_groups) and a.created_at > since;

  return jsonb_build_object(
    'server_time', now(),
    'me', me,
    'group_ids', to_jsonb(my_groups),
    'groups', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
      from public.groups g
      where g.id = any (my_groups) and g.updated_at > since
    ),
    -- 成員名單很小，每次完整回傳，手機才能移除已經離開或被移除的成員
    'group_members', (
      select coalesce(jsonb_agg(to_jsonb(gm)), '[]'::jsonb)
      from public.group_members gm
      where gm.group_id = any (my_groups)
    ),
    'expenses', (
      select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb)
      from public.expenses e
      where e.group_id = any (my_groups) and e.updated_at > since
    ),
    'expense_splits', (
      select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      from public.expense_splits s
      join public.expenses e on e.id = s.expense_id
      where e.group_id = any (my_groups) and e.updated_at > since
    ),
    'repayments', (
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
      from public.repayments r
      where r.group_id = any (my_groups) and r.updated_at > since
    ),
    'activities', activity_rows,
    'families', (
      select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)
      from public.families f where f.id = any (visible_families)
    ),
    'family_members', (
      select coalesce(jsonb_agg(to_jsonb(fm)), '[]'::jsonb)
      from public.family_members fm where fm.family_id = any (visible_families)
    ),
    'group_family_settings', (
      select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      from public.group_family_settings s where s.group_id = any (my_groups)
    ),
    'persons', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'display_name', coalesce(pr.display_name, p.display_name),
        'avatar_url', pr.avatar_url,
        'merged_into', p.merged_into
      )), '[]'::jsonb)
      from public.persons p
      left join public.profiles pr on pr.id = p.user_id
      where
        -- 自己家庭的成員每次都回傳（不一定在任何群組中）
        p.id in (select fm.person_id from public.family_members fm where fm.family_id = my_family)
        or (
          (
            p.id = me
            or p.id in (select gm.person_id from public.group_members gm where gm.group_id = any (my_groups))
            or p.id in (select a.actor_person_id from public.activities a where a.group_id = any (my_groups))
          )
          and (
            greatest(p.updated_at, pr.updated_at) > since
            or p.id in (select (r->>'person_id')::uuid from jsonb_array_elements(member_rows) r)
            or p.id in (select (r->>'actor_person_id')::uuid from jsonb_array_elements(activity_rows) r)
          )
        )
    )
  );
end
$$;
