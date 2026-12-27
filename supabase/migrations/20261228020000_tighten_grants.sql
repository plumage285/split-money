-- 收緊預設權限：前端角色只拿到明確授權的權限，其餘一律由 RPC 處理
-- （新專案的預設權限會把所有資料表的全部權限給 anon / authenticated）

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.profiles, public.persons, public.groups, public.group_members to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

-- 之後新增的資料表、函式預設不給任何權限，需要時在 migration 中明確授權
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- 既有函式：只開放給需要的角色
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
