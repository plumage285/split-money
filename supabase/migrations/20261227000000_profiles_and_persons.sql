-- 階段 2：使用者與成員（SPEC 3、4、5.12、9）

-- 真實使用者的公開資料
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  avatar_url text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- 已註冊使用者的顯示名稱全系統唯一（不分大小寫、去掉前後空白）
create unique index profiles_display_name_unique
  on public.profiles (lower(btrim(display_name)));

-- LINE 帳號對應：只有伺服器端（service role）能讀寫，不開放給前端
create table public.line_identities (
  line_user_id text primary key,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 所有參與分帳的成員：user_id 有值是真實使用者，null 是虛擬成員
create table public.persons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users (id) on delete set null,
  display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 30),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint persons_virtual_has_name check (user_id is not null or display_name is not null)
);

-- RLS
alter table public.profiles enable row level security;
alter table public.line_identities enable row level security;
alter table public.persons enable row level security;

-- 已登入的人都能讀取 profiles（搜尋成員要用名稱和大頭貼）
create policy "profiles readable by signed-in users"
  on public.profiles for select
  to authenticated
  using (true);

-- 只能改自己的資料，而且只能改名稱和大頭貼（is_admin 不能自己改）
create policy "users update own profile"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

-- line_identities 沒有任何 policy：前端完全讀不到
revoke all on public.line_identities from anon, authenticated;

-- persons：階段 2 先只開放讀取自己，群組相關的規則在階段 3 補上
create policy "users read own person"
  on public.persons for select
  to authenticated
  using (user_id = auth.uid());

revoke insert, update, delete on public.persons from anon;
