-- 階段 8：個人設定（大頭貼、顯示名稱）與朋友（SPEC 5.10、5.11、5.12）

-- ---------- 大頭貼 ----------
-- 公開讀取；每個人只能寫自己資料夾（<user id>/...）裡的檔案
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "users upload own avatars" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "users update own avatars" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "users delete own avatars" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 修改個人資料 ----------
-- 改由函式處理，才能回傳「名稱已被使用」這種看得懂的錯誤
revoke update on public.profiles from authenticated;
drop policy if exists "users update own profile" on public.profiles;

create function public.update_profile(p_display_name text, p_avatar_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  name text := btrim(p_display_name);
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  if name is null or char_length(name) not between 1 and 30 then
    raise exception 'invalid_display_name' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.profiles where lower(btrim(display_name)) = lower(name) and id <> uid
  ) then
    raise exception 'name_taken' using errcode = 'P0001';
  end if;
  -- 大頭貼只能是 LINE 原本的，或自己資料夾裡上傳的檔案
  if p_avatar_url is not null
    and p_avatar_url is distinct from (select avatar_url from public.profiles where id = uid)
    and p_avatar_url not like '%/storage/v1/object/public/avatars/' || uid::text || '/%'
  then
    raise exception 'invalid_avatar' using errcode = 'P0001';
  end if;

  update public.profiles set display_name = name, avatar_url = p_avatar_url where id = uid;
end
$$;

revoke execute on function public.update_profile(text, text) from public, anon;
grant execute on function public.update_profile(text, text) to authenticated;

-- ---------- 朋友詳細頁需要看到對方的家庭成員 ----------
drop policy "read visible persons" on public.persons;
create policy "read visible persons"
  on public.persons for select to authenticated
  using (
    user_id = auth.uid()
    or created_by = auth.uid()
    or exists (
      select 1 from public.group_members gm
      where gm.person_id = persons.id and public.is_group_member(gm.group_id)
    )
    or (public.family_of(id) is not null and public.can_see_family(public.family_of(id)))
  );

-- 同步：看得到的家庭的成員都回傳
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
        -- 看得到的家庭成員每次都回傳（不一定和我同群組，朋友頁要顯示）
        p.id in (select fm.person_id from public.family_members fm where fm.family_id = any (visible_families))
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
