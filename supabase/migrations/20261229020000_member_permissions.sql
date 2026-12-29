-- 群組設定的權限放寬（SPEC 5.9）：除了刪除群組，群組任何成員都可以改
-- 1. 移除成員：任何成員都可以移除別人（淨額要為 0，建立者不能被移除，自己要用退出群組）
-- 2. 家庭模式與群組內戶長：任何成員都可以改，不限該家庭的成員

create or replace function public.remove_group_member(p_group_id uuid, p_person_id uuid)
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
  -- 群組任何成員都可以移除別人；自己要用「退出群組」
  if target = public.my_person_id() then
    raise exception 'use_leave_group' using errcode = 'P0001';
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
      or exists (select 1 from public.expense_payers x join public.expenses e on e.id = x.expense_id
                 where e.group_id = p_group_id and x.person_id = target)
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

create or replace function public.set_group_family(
  p_group_id uuid,
  p_family_id uuid,
  p_enabled boolean,
  p_head_person_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row public.group_family_settings;
  family_name text;
begin
  perform public._assert_editable(p_group_id);
  -- 群組任何成員都可以改，只要這個家庭有人在群組裡
  if not exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.left_at is null
      and public.family_of(gm.person_id) = p_family_id
  ) then
    raise exception 'family_not_in_group' using errcode = 'P0001';
  end if;

  if p_head_person_id is not null and (
    public.family_of(p_head_person_id) is distinct from p_family_id
    or not public._is_active_member(p_group_id, p_head_person_id)
  ) then
    raise exception 'invalid_head' using errcode = 'P0001';
  end if;

  select * into old_row from public.group_family_settings
  where group_id = p_group_id and family_id = p_family_id;
  select name into family_name from public.families where id = p_family_id;

  insert into public.group_family_settings (group_id, family_id, enabled, head_person_id)
  values (p_group_id, p_family_id, p_enabled, p_head_person_id)
  on conflict (group_id, family_id) do update
    set enabled = excluded.enabled, head_person_id = excluded.head_person_id;

  update public.groups set updated_at = now() where id = p_group_id;

  if coalesce(old_row.enabled, false) <> p_enabled then
    perform public._log(p_group_id, case when p_enabled then 'family_mode_on' else 'family_mode_off' end,
      p_family_id, jsonb_build_object('family', family_name));
  end if;
  if p_enabled and old_row.head_person_id is distinct from p_head_person_id then
    perform public._log(p_group_id, 'family_head_changed', p_family_id, jsonb_build_object(
      'family', family_name,
      'head', public.person_name(coalesce(p_head_person_id,
        (select head_person_id from public.families where id = p_family_id)))
    ));
  end if;
end
$$;
