import { useLiveQuery } from 'dexie-react-hooks'
import { supabase } from '../lib/supabase'
import { getMeta, setMeta } from './db'

/**
 * 匯率（SPEC 7）：伺服器每天更新一次，手機上快取最新的一份，離線時也能用。
 * rates 是「1 單位 base 可以換多少該幣別」。
 */
export interface RateTable {
  date: string
  base: string
  rates: Record<string, number>
}

const KEY = 'rates'

/** 本機快取不是今天的就向伺服器拿最新的一份；失敗不影響其他同步 */
export async function refreshRates() {
  const cached = await getMeta<RateTable>(KEY)
  const today = new Date().toISOString().slice(0, 10)
  if (cached?.date === today) return
  const { data, error } = await supabase
    .from('exchange_rates')
    .select('date, base, rates')
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!error && data) await setMeta(KEY, data as RateTable)
}

export function useRates(): RateTable | null | undefined {
  return useLiveQuery(async () => (await getMeta<RateTable>(KEY)) ?? null)
}

/** 1 單位 from 等於多少 to，取到小數第 8 位（和資料庫欄位精度相同） */
export function rateBetween(table: RateTable | null | undefined, from: string, to: string) {
  if (from === to) return 1
  const a = table?.rates[from]
  const b = table?.rates[to]
  if (!a || !b) return null
  return Number((b / a).toFixed(8))
}
