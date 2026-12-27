-- 新專案預設不會把資料表權限給 anon / authenticated，需明確授權（實際能讀哪些列仍由 RLS 決定）
grant select on public.profiles to authenticated;
grant select on public.persons to authenticated;

-- 讓排程能對資料庫發出一個輕量查詢，避免免費專案被暫停（SPEC 2.1）
create function public.ping()
returns timestamptz
language sql
stable
as $$ select now() $$;

revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
