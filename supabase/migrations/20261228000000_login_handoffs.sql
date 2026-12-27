-- 自動轉交登入（SPEC 3.3）
-- iOS 主畫面 app 發起 LINE 登入後，登入會在 Safari 完成；
-- 這張表把 Safari 完成的登入轉交回原本發起的 app。只有伺服器端能讀寫。
create table public.login_handoffs (
  id uuid primary key default gen_random_uuid(),
  -- 發起登入的 app 持有的密鑰的 SHA-256，用來證明領取者就是發起者
  secret_hash text not null,
  -- 送給 LINE 的 nonce，驗證 ID token 用
  nonce text not null,
  -- 發起時的網路位置，和完成時比對
  start_ip text,
  status text not null default 'pending' check (status in ('pending', 'ready', 'needs_code')),
  user_id uuid references auth.users (id) on delete cascade,
  -- 網路位置不符時，Safari 顯示的 6 位數登入碼（SHA-256）
  code_hash text,
  code_attempts int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes'
);

alter table public.login_handoffs enable row level security;
revoke all on public.login_handoffs from anon, authenticated;
