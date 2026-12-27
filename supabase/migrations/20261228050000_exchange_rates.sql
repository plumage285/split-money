-- 階段 5：匯率（SPEC 7）
-- 每天由 update-rates 函式寫入一筆；rates 是「1 單位 base 可以換多少該幣別」
create table public.exchange_rates (
  date date primary key,
  base text not null default 'USD',
  rates jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.exchange_rates enable row level security;

create policy "signed-in users read exchange rates"
  on public.exchange_rates for select to authenticated
  using (true);

grant select on public.exchange_rates to authenticated;
