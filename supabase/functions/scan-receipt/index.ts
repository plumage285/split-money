// 收據辨識：讀出實付總額、幣別、店名，以及管理後台開啟時的明細（SPEC 11.1）
// 照片只在這次請求的記憶體裡用一次，不存檔、不寫資料庫，也不寫進 log。

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? readPublishableKey()
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY')
const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-flash-lite-latest'
/** 主要模型失敗時改用的備用模型（SPEC 11.1）；設成空字串可以關掉 */
const FALLBACK_MODEL = Deno.env.get('GEMINI_FALLBACK_MODEL') ?? 'gemini-3.1-flash-lite'
/** base64 字串的上限，約等於 1.5MB 的照片 */
const MAX_IMAGE_CHARS = 2_000_000
/** Gemini 暫時失敗時，同一個模型重試前等多久 */
const RETRY_DELAYS = [1000]
const RETRY_STATUS = [500, 503, 504]

function readPublishableKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')
    return keys.default ?? Object.values(keys)[0] ?? ''
  } catch {
    return ''
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const MAX_ITEMS = 40

const BASE_PROMPT = `You read one photo of a shop receipt or bill.
Return JSON only, with these fields:
- total: the final amount actually paid, including tax, service charge and tip. Not the subtotal, not the cash tendered, not the change. A plain number without thousands separators. null if you cannot find it with confidence.
- currency: the ISO 4217 code only when the receipt shows it clearly (a code like NZD, or a symbol that is not ambiguous like ¥ in Japan, €, £, ₩, ฿). null for a bare "$" or when unsure.
- merchant: the shop or restaurant name as printed, at most 30 characters, keeping the branch name if any. null if not visible.`

const ITEMS_PROMPT = `
- items: every purchased line item, in printed order, at most ${MAX_ITEMS}.
  - name: the item name exactly as printed, in the original language and script.
  - translation: the name translated into Traditional Chinese as used in Taiwan, short and natural. null when the printed name is already Chinese.
  - quantity: a whole number, 1 when not shown.
  - amount: the line amount actually charged for this line (unit price times quantity), a plain number.
  Leave out subtotal, tax, service charge, discount, payment, change and points lines. An empty list if no items can be read.`

const NOT_RECEIPT = `
If the photo is not a receipt, return every field as null (items as an empty list).`

const ITEM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    translation: { type: 'STRING', nullable: true },
    quantity: { type: 'INTEGER' },
    amount: { type: 'NUMBER' },
  },
  required: ['name', 'translation', 'quantity', 'amount'],
}

function schema(withItems: boolean) {
  return {
    type: 'OBJECT',
    properties: {
      total: { type: 'NUMBER', nullable: true },
      currency: { type: 'STRING', nullable: true },
      merchant: { type: 'STRING', nullable: true },
      ...(withItems ? { items: { type: 'ARRAY', items: ITEM_SCHEMA } } : {}),
    },
    required: ['total', 'currency', 'merchant', ...(withItems ? ['items'] : [])],
  }
}

interface GeminiItem {
  name?: unknown
  translation?: unknown
  quantity?: unknown
  amount?: unknown
}

interface GeminiResult {
  total: number | null
  currency: string | null
  merchant: string | null
  items?: GeminiItem[]
}

type GeminiError = 'busy' | 'quota_day' | 'quota_minute' | 'service_failed' | 'unreadable'

/**
 * 先用主要模型，暫時失敗時等 1 秒重試一次；還是失敗（忙碌、額度用完、服務錯誤）就改用備用模型，
 * 一樣可以重試一次（SPEC 11.1）。照片讀不到不換模型。
 */
async function askGemini(
  image: string,
  mime: string,
  withItems: boolean,
): Promise<GeminiResult | { error: GeminiError }> {
  const models = [MODEL, ...(FALLBACK_MODEL && FALLBACK_MODEL !== MODEL ? [FALLBACK_MODEL] : [])]
  const errors: GeminiError[] = []
  for (const model of models) {
    const result = await askModel(model, image, mime, withItems)
    if (!('error' in result) || result.error === 'unreadable') {
      if (model !== MODEL) console.log('Gemini fallback used', model)
      return result
    }
    errors.push(result.error)
  }
  // 都失敗時：有一個是忙碌就請使用者稍後再試；其次是額度；其他是服務錯誤
  const error =
    errors.find((e) => e === 'busy') ??
    errors.find((e) => e === 'quota_day' || e === 'quota_minute') ??
    'service_failed'
  return { error }
}

async function askModel(
  model: string,
  image: string,
  mime: string,
  withItems: boolean,
): Promise<GeminiResult | { error: GeminiError }> {
  const prompt = BASE_PROMPT + (withItems ? ITEMS_PROMPT : '') + NOT_RECEIPT
  const request = () =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY! },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ inline_data: { mime_type: mime, data: image } }, { text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: schema(withItems),
        },
      }),
    })
  // 503、500、504 或連線失敗通常是暫時的
  let res: Response | null = null
  for (let attempt = 0; attempt < RETRY_DELAYS.length + 1; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt - 1]))
    try {
      res = await request()
    } catch (e) {
      console.error('Gemini fetch failed', model, attempt + 1, String(e).slice(0, 200))
      res = null
      continue
    }
    if (!RETRY_STATUS.includes(res.status)) break
    console.error('Gemini error', model, res.status, attempt + 1, (await res.text()).slice(0, 300))
  }
  if (!res) return { error: 'service_failed' }
  if (RETRY_STATUS.includes(res.status))
    return { error: res.status === 503 ? 'busy' : 'service_failed' }
  if (res.status === 429) {
    const text = await res.text()
    console.error('Gemini quota', model, text.slice(0, 300))
    // 每天的額度和每分鐘的額度回不同的錯誤碼，前端顯示不同的訊息
    return { error: /PerDay/i.test(text) ? 'quota_day' : 'quota_minute' }
  }
  if (!res.ok) {
    console.error('Gemini error', model, res.status, (await res.text()).slice(0, 500))
    return { error: 'service_failed' }
  }
  const data = await res.json()
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text
  try {
    return JSON.parse(text) as GeminiResult
  } catch {
    return { error: 'unreadable' }
  }
}

function clean(result: GeminiResult) {
  const total =
    typeof result.total === 'number' && Number.isFinite(result.total) && result.total > 0
      ? Math.round(result.total * 100) / 100
      : null
  const currency =
    typeof result.currency === 'string' && /^[A-Z]{3}$/.test(result.currency.trim().toUpperCase())
      ? result.currency.trim().toUpperCase()
      : null
  const merchant =
    typeof result.merchant === 'string' && result.merchant.trim()
      ? result.merchant.trim().replace(/\s+/g, ' ').slice(0, 30)
      : null
  return { total, currency, merchant }
}

const text = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null

function cleanItems(items: GeminiItem[] | undefined) {
  if (!Array.isArray(items)) return []
  return items.slice(0, MAX_ITEMS).flatMap((item) => {
    const name = text(item.name, 60)
    const amount =
      typeof item.amount === 'number' && Number.isFinite(item.amount) ? item.amount : null
    if (!name || amount === null) return []
    const translation = text(item.translation, 60)
    const quantity =
      typeof item.quantity === 'number' && Number.isInteger(item.quantity) && item.quantity > 0
        ? Math.min(item.quantity, 999)
        : 1
    return [
      {
        name,
        translation: translation && translation !== name ? translation : null,
        quantity,
        amount: Math.round(amount * 100) / 100,
      },
    ]
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405)
  if (!GEMINI_API_KEY) return reply({ error: 'not_configured' }, 503)

  const authorization = req.headers.get('Authorization')
  if (!authorization) return reply({ error: 'not_signed_in' }, 401)

  let body: { image?: unknown; mime?: unknown }
  try {
    body = await req.json()
  } catch {
    return reply({ error: 'bad_request' }, 400)
  }
  const image = typeof body.image === 'string' ? body.image : ''
  const mime = body.mime === 'image/png' || body.mime === 'image/webp' ? body.mime : 'image/jpeg'
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image)) return reply({ error: 'bad_request' }, 400)
  if (image.length > MAX_IMAGE_CHARS) return reply({ error: 'too_large' }, 413)

  // 用使用者自己的身分扣次數，沒登入的會在這裡被擋下
  const supabase = createClient(SUPABASE_URL, ANON_KEY || (req.headers.get('apikey') ?? ''), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  })
  // 上限和要不要讀明細都照管理後台的設定
  const { data: quota, error: quotaError } = await supabase.rpc('take_receipt_scan')
  if (quotaError) {
    const signedOut = quotaError.message.includes('not_signed_in') || quotaError.code === 'PGRST301'
    if (!signedOut) console.error('take_receipt_scan failed', quotaError.message)
    return reply({ error: signedOut ? 'not_signed_in' : 'service_failed' }, signedOut ? 401 : 500)
  }
  if (!quota?.allowed) return reply({ error: 'limit_reached', limit: quota?.limit }, 429)

  const withItems = quota.items !== false
  const result = await askGemini(image, mime, withItems)
  if ('error' in result) {
    // 不是使用者造成的失敗退回這次；讀不到的照片不退（SPEC 11.1）
    let remaining = quota.remaining
    if (result.error !== 'unreadable' && quota.ticket) {
      const { data: left, error: refundError } = await supabase.rpc('refund_receipt_scan', {
        p_ticket: quota.ticket,
      })
      if (refundError) console.error('refund_receipt_scan failed', refundError.message)
      else if (typeof left === 'number') remaining = left
    }
    const status = result.error.startsWith('quota') ? 429 : result.error === 'busy' ? 503 : 502
    return reply({ error: result.error, remaining }, status)
  }
  const cleaned = clean(result)
  if (cleaned.total === null) {
    return reply({ error: 'unreadable', remaining: quota.remaining }, 422)
  }
  return reply({
    ...cleaned,
    items: withItems ? cleanItems(result.items) : [],
    remaining: quota.remaining,
    limit: quota.limit,
  })
})
