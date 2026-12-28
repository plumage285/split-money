// 收據辨識：讀出實付總額、幣別和店名（SPEC 11.1）
// 照片只在這次請求的記憶體裡用一次，不存檔、不寫資料庫，也不寫進 log。

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? readPublishableKey()
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY')
const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-flash-lite-latest'
const DAILY_LIMIT = Number(Deno.env.get('RECEIPT_DAILY_LIMIT') ?? 8)
/** base64 字串的上限，約等於 1.5MB 的照片 */
const MAX_IMAGE_CHARS = 2_000_000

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

const PROMPT = `You read one photo of a shop receipt or bill.
Return JSON only, with these fields:
- total: the final amount actually paid, including tax, service charge and tip. Not the subtotal, not the cash tendered, not the change. A plain number without thousands separators. null if you cannot find it with confidence.
- currency: the ISO 4217 code only when the receipt shows it clearly (a code like NZD, or a symbol that is not ambiguous like ¥ in Japan, €, £, ₩, ฿). null for a bare "$" or when unsure.
- merchant: the shop or restaurant name as printed, at most 30 characters, keeping the branch name if any. null if not visible.
If the photo is not a receipt, return all three as null.`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    total: { type: 'NUMBER', nullable: true },
    currency: { type: 'STRING', nullable: true },
    merchant: { type: 'STRING', nullable: true },
  },
  required: ['total', 'currency', 'merchant'],
}

interface GeminiResult {
  total: number | null
  currency: string | null
  merchant: string | null
}

async function askGemini(image: string, mime: string): Promise<GeminiResult | { error: string }> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY! },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT }],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: SCHEMA,
        },
      }),
    },
  )
  if (res.status === 429) {
    const text = await res.text()
    // 每天的額度和每分鐘的額度回不同的錯誤碼，前端顯示不同的訊息
    return { error: /PerDay/i.test(text) ? 'quota_day' : 'quota_minute' }
  }
  if (!res.ok) {
    console.error('Gemini error', res.status, (await res.text()).slice(0, 500))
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
  const { data: quota, error: quotaError } = await supabase.rpc('take_receipt_scan', {
    p_limit: DAILY_LIMIT,
  })
  if (quotaError) {
    const signedOut = quotaError.message.includes('not_signed_in') || quotaError.code === 'PGRST301'
    if (!signedOut) console.error('take_receipt_scan failed', quotaError.message)
    return reply({ error: signedOut ? 'not_signed_in' : 'service_failed' }, signedOut ? 401 : 500)
  }
  if (!quota?.allowed)
    return reply({ error: 'limit_reached', limit: quota?.limit ?? DAILY_LIMIT }, 429)

  const result = await askGemini(image, mime)
  if ('error' in result) {
    const status = result.error.startsWith('quota') ? 429 : 502
    return reply({ error: result.error, remaining: quota.remaining }, status)
  }
  const cleaned = clean(result)
  if (cleaned.total === null) {
    return reply({ error: 'unreadable', remaining: quota.remaining }, 422)
  }
  return reply({ ...cleaned, remaining: quota.remaining, limit: quota.limit })
})
