// 每天抓一次匯率（SPEC 7）
// 由 GitHub Actions 每天呼叫；同一天已經抓過就直接略過，所以重複呼叫也沒關係。

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!

function readServiceKey(): string | undefined {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
    return keys.default ?? Object.values(keys)[0]
  } catch {
    return undefined
  }
}

const admin = createClient(SUPABASE_URL, readServiceKey()!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

// 免費、免金鑰的匯率資料，每天更新一次（https://www.exchangerate-api.com）
const SOURCE_URL = 'https://open.er-api.com/v6/latest/USD'

Deno.serve(async () => {
  const today = new Date().toISOString().slice(0, 10)

  const { data: existing } = await admin
    .from('exchange_rates')
    .select('date')
    .eq('date', today)
    .maybeSingle()
  if (existing) return Response.json({ status: 'already_updated', date: today })

  const res = await fetch(SOURCE_URL)
  const data = await res.json()
  if (!res.ok || data.result !== 'success' || !data.rates) {
    console.error('Failed to fetch rates', data)
    return Response.json({ status: 'fetch_failed' }, { status: 502 })
  }

  const { error } = await admin
    .from('exchange_rates')
    .upsert({ date: today, base: data.base_code, rates: data.rates, fetched_at: new Date().toISOString() })
  if (error) {
    console.error(error)
    return Response.json({ status: 'save_failed' }, { status: 500 })
  }
  return Response.json({ status: 'updated', date: today, currencies: Object.keys(data.rates).length })
})
