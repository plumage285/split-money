-- 群組改名、刪除、退出（SPEC 5.9）

-- 任何成員都可以改名；封存的群組是唯讀
create function public.rename_group(p_group_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.groups where id = p_group_id and archived_at is not null) then
    raise exception 'archived' using errcode = 'P0001';
  end if;
  if char_length(btrim(p_name)) not between 1 and 50 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  update public.groups set name = btrim(p_name) where id = p_group_id;
end
$$;

-- 只有建立者可以刪除群組；所有成員的紀錄一起刪除
create function public.delete_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  creator uuid;
begin
  select creator_person_id into creator from public.groups where id = p_group_id;
  if creator is null then
    return; -- 重送：已經刪除
  end if;
  if creator <> public.my_person_id() then
    raise exception 'not_creator' using errcode = 'P0001';
  end if;
  delete from public.groups where id = p_group_id;
end
$$;

-- 成員自行退出：原本的紀錄轉給一位同名的虛擬成員（SPEC 5.9）
-- 建立者不能退出，只能刪除群組。淨額必須為 0 的檢查在階段 4 加入帳款後補上。
create function public.leave_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  replacement uuid;
begin
  if not public.is_group_member(p_group_id) then
    return; -- 重送：已經退出
  end if;
  if exists (select 1 from public.groups where id = p_group_id and creator_person_id = me) then
    raise exception 'creator_cannot_leave' using errcode = 'P0001';
  end if;

  insert into public.persons (display_name, created_by)
  values (public.person_name(me), auth.uid())
  returning id into replacement;

  update public.group_members
  set person_id = replacement
  where group_id = p_group_id and person_id = me;
end
$$;

revoke execute on function public.rename_group(uuid, text) from public, anon;
revoke execute on function public.delete_group(uuid) from public, anon;
revoke execute on function public.leave_group(uuid) from public, anon;
grant execute on function public.rename_group(uuid, text) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
