-- 管理後台（SPEC 3.4）：admin 可以看到所有家庭、群組、註冊使用者，並管理家庭。
-- 改名、加入 / 移除成員、設定戶長沿用一般的家庭 RPC（_assert_family_editor 已經允許 admin）。

create function public._assert_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = 'P0001';
  end if;
end
$$;

revoke execute on function public._assert_admin() from public, anon, authenticated;

-- 後台總覽：家庭（含成員）、群組、註冊使用者。不回傳 email。
create function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._assert_admin();
  return jsonb_build_object(
    'families', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id,
        'name', f.name,
        'head_person_id', f.head_person_id,
        'created_at', f.created_at,
        'members', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'person_id', p.id,
            'display_name', public.person_name(p.id),
            'avatar_url', pr.avatar_url,
            'is_virtual', p.user_id is null
          ) order by fm.added_at), '[]'::jsonb)
          from public.family_members fm
          join public.persons p on p.id = fm.person_id
          left join public.profiles pr on pr.id = p.user_id
          where fm.family_id = f.id
        )
      ) order by f.created_at), '[]'::jsonb)
      from public.families f
    ),
    'groups', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'currency', g.currency,
        'color', g.color,
        'archived_at', g.archived_at,
        'created_at', g.created_at,
        'creator', public.person_name(g.creator_person_id),
        'member_count', (select count(*) from public.group_members gm
          where gm.group_id = g.id and gm.left_at is null),
        'expense_count', (select count(*) from public.expenses e
          where e.group_id = g.id and e.deleted_at is null),
        'total', (select coalesce(sum(e.amount), 0) from public.expenses e
          where e.group_id = g.id and e.deleted_at is null)
          - (select coalesce(sum(r.amount), 0) from public.expense_refunds r
            join public.expenses e on e.id = r.expense_id
            where r.group_id = g.id and r.deleted_at is null and e.deleted_at is null)
      ) order by g.created_at desc), '[]'::jsonb)
      from public.groups g
    ),
    'users', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id', p.id,
        'display_name', pr.display_name,
        'avatar_url', pr.avatar_url,
        'is_admin', pr.is_admin,
        'created_at', pr.created_at,
        'last_sign_in_at', u.last_sign_in_at,
        'family_id', public.family_of(p.id),
        'group_count', (select count(*) from public.group_members gm
          where gm.person_id = p.id and gm.left_at is null)
      ) order by pr.created_at), '[]'::jsonb)
      from public.profiles pr
      join auth.users u on u.id = pr.id
      join public.persons p on p.user_id = pr.id and p.merged_into is null
    )
  );
end
$$;

-- admin 幫別人建立家庭：p_head_person_id 是戶長，也是第一位成員
create function public.admin_create_family(p_family_id uuid, p_name text, p_head_person_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  head uuid := public.resolve_person(p_head_person_id);
begin
  perform public._assert_admin();
  if exists (select 1 from public.families where id = p_family_id) then
    return; -- 重送
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 30 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if head is null then
    raise exception 'person_not_found' using errcode = 'P0001';
  end if;
  if public.family_of(head) is not null then
    raise exception 'already_in_family' using errcode = 'P0001';
  end if;
  insert into public.families (id, name, head_person_id) values (p_family_id, btrim(p_name), head);
  insert into public.family_members (family_id, person_id) values (p_family_id, head);
  perform public._touch_family_groups(p_family_id);
end
$$;

-- admin 刪除家庭：成員和各群組的家庭模式設定一起刪除
create function public.admin_delete_family(p_family_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._assert_admin();
  if not exists (select 1 from public.families where id = p_family_id) then
    return; -- 重送
  end if;
  perform public._touch_family_groups(p_family_id);
  delete from public.families where id = p_family_id;
end
$$;

revoke execute on function public.admin_overview() from public, anon;
revoke execute on function public.admin_create_family(uuid, text, uuid) from public, anon;
revoke execute on function public.admin_delete_family(uuid) from public, anon;
grant execute on function public.admin_overview() to authenticated;
grant execute on function public.admin_create_family(uuid, text, uuid) to authenticated;
grant execute on function public.admin_delete_family(uuid) to authenticated;
