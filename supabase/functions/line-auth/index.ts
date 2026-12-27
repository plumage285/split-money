// LINE 登入（SPEC 3.1、3.3）
//
// 三個動作：
// - start：app 發起登入，登記一筆「等待中的登入」，回傳 handoffId（當作 OAuth state）和 nonce
// - callback：LINE 導回後，用授權碼換 ID token 並驗證，找到或建立使用者
//     - 帶著發起時的密鑰（同一個瀏覽器）→ 直接回傳 session
//     - 沒有密鑰（iOS：登入在 Safari 完成）→ 標記為完成，等原本的 app 來領取
// - claim：原本的 app 用密鑰領取 session；網路位置不符時還需要 6 位數登入碼

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const LINE_CHANNEL_ID = Deno.env.get('LINE_CHANNEL_ID')!
const LINE_CHANNEL_SECRET = Deno.env.get('LINE_CHANNEL_SECRET')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!

// 新版金鑰放在 SUPABASE_SECRET_KEYS（JSON），舊版是 SUPABASE_SERVICE_ROLE_KEY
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
const SERVICE_ROLE_KEY = readServiceKey()!

// 只接受這些回呼網址，避免授權碼被導到別的地方
const ALLOWED_REDIRECT_URIS = new Set(
  (Deno.env.get('LINE_REDIRECT_URIS') ??
    'https://split-money-with-friends.vercel.app/auth/callback,http://localhost:5173/auth/callback')
    .split(',')
    .map((s) => s.trim()),
)

const MAX_NAME_LENGTH = 30
const MAX_CODE_ATTEMPTS = 5

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

// ---------- 小工具 ----------

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function randomHex(bytes = 16): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

function randomCode(): string {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return String(buf[0] % 1_000_000).padStart(6, '0')
}

function clientIp(req: Request): string | null {
  const forwarded = req.headers.get('x-forwarded-for')
  return forwarded?.split(',')[0].trim() || req.headers.get('cf-connecting-ip')
}

/** 同一個網路：IPv4 要完全相同；IPv6 比對前 64 位元（同一個子網路） */
function sameNetwork(a: string | null, b: string | null): boolean {
  if (!a || !b) return false
  if (a === b) return true
  if (!a.includes(':') || !b.includes(':')) return false
  const prefix = (ip: string) => expandIpv6(ip).slice(0, 4).join(':')
  return prefix(a) === prefix(b)
}

function expandIpv6(ip: string): string[] {
  const [head, tail = ''] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const missing = ip.includes('::') ? 8 - h.length - t.length : 0
  return [...h, ...Array(missing).fill('0'), ...t].map((p) => p.toLowerCase().replace(/^0+(?=.)/, ''))
}

const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)

// ---------- LINE ----------

interface LineProfile {
  sub: string
  name?: string
  picture?: string
}

async function exchangeCode(code: string, redirectUri: string): Promise<string> {
  const res = await fetch('https://api.line.me/oauth2/v2.1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: LINE_CHANNEL_ID,
      client_secret: LINE_CHANNEL_SECRET,
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.id_token) {
    console.error('LINE token exchange failed', data)
    throw new HttpError(401, 'login_failed')
  }
  return data.id_token
}

async function verifyIdToken(idToken: string, nonce: string): Promise<LineProfile> {
  const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: LINE_CHANNEL_ID, nonce }),
  })
  const data = await res.json()
  if (!res.ok || !data.sub) {
    console.error('LINE ID token verification failed', data)
    throw new HttpError(401, 'login_failed')
  }
  return data
}

// ---------- 使用者與 session ----------

function lineEmail(sub: string) {
  return `${sub.toLowerCase()}@line-users.invalid`
}

/** 名稱已被使用時加上編號：「小明」→「小明 2」→「小明 3」（SPEC 5.12） */
async function insertProfileWithUniqueName(
  client: SupabaseClient,
  userId: string,
  preferredName: string,
  avatarUrl: string | null,
) {
  const base = (preferredName.trim() || '新朋友').slice(0, MAX_NAME_LENGTH)
  for (let n = 1; n <= 100; n++) {
    const suffix = n === 1 ? '' : ` ${n}`
    const name = base.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix
    const { error } = await client
      .from('profiles')
      .insert({ id: userId, display_name: name, avatar_url: avatarUrl })
    if (!error) return
    if (error.code !== '23505') throw error
    // 23505：名稱重複，或 profile 已經存在
    const { data: existing } = await client.from('profiles').select('id').eq('id', userId).maybeSingle()
    if (existing) return
  }
  throw new Error('Could not find an available display name')
}

/** 找到 LINE 帳號對應的使用者；沒有就建立 */
async function findOrCreateUser(line: LineProfile): Promise<string> {
  const { data: identity } = await admin
    .from('line_identities')
    .select('user_id')
    .eq('line_user_id', line.sub)
    .maybeSingle()
  if (identity) return identity.user_id

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: lineEmail(line.sub),
    email_confirm: true,
    user_metadata: { provider: 'line' },
  })
  if (createError || !created.user) throw createError ?? new Error('createUser failed')
  const userId = created.user.id

  const { error: identityError } = await admin
    .from('line_identities')
    .insert({ line_user_id: line.sub, user_id: userId })
  if (identityError) throw identityError

  await insertProfileWithUniqueName(admin, userId, line.name ?? '', line.picture ?? null)

  const { error: personError } = await admin
    .from('persons')
    .insert({ user_id: userId, created_by: userId })
  if (personError) throw personError

  return userId
}

async function createSession(userId: string) {
  const { data: user, error: userError } = await admin.auth.admin.getUserById(userId)
  if (userError || !user.user?.email) throw userError ?? new Error('user not found')

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: user.user.email,
  })
  if (linkError || !link.properties?.hashed_token) {
    throw linkError ?? new Error('generateLink failed')
  }

  const client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.verifyOtp({
    type: 'email',
    token_hash: link.properties.hashed_token,
  })
  if (error || !data.session) throw error ?? new Error('verifyOtp failed')
  return { access_token: data.session.access_token, refresh_token: data.session.refresh_token }
}

// ---------- 轉交 ----------

interface Handoff {
  id: string
  secret_hash: string
  nonce: string
  start_ip: string | null
  status: 'pending' | 'ready' | 'needs_code'
  user_id: string | null
  code_hash: string | null
  code_attempts: number
  expires_at: string
}

async function loadHandoff(id: unknown): Promise<Handoff> {
  if (!isUuid(id)) throw new HttpError(400, 'invalid_handoff')
  const { data } = await admin.from('login_handoffs').select('*').eq('id', id).maybeSingle()
  if (!data || new Date(data.expires_at) < new Date()) throw new HttpError(410, 'expired')
  return data
}

async function finishHandoff(id: string, userId: string) {
  await admin.from('login_handoffs').delete().eq('id', id)
  return createSession(userId)
}

async function start(req: Request, body: Record<string, unknown>) {
  const { secretHash } = body
  if (typeof secretHash !== 'string' || !/^[0-9a-f]{64}$/.test(secretHash)) {
    throw new HttpError(400, 'invalid_secret_hash')
  }
  // 順便清掉過期的紀錄
  await admin.from('login_handoffs').delete().lt('expires_at', new Date().toISOString())

  const nonce = randomHex()
  const { data, error } = await admin
    .from('login_handoffs')
    .insert({ secret_hash: secretHash, nonce, start_ip: clientIp(req) })
    .select('id')
    .single()
  if (error) throw error
  return { handoffId: data.id, nonce }
}

async function callback(req: Request, body: Record<string, unknown>) {
  const { code, state, redirectUri, secret } = body
  if (typeof code !== 'string' || typeof redirectUri !== 'string') {
    throw new HttpError(400, 'missing_parameters')
  }
  if (!ALLOWED_REDIRECT_URIS.has(redirectUri)) throw new HttpError(400, 'invalid_redirect_uri')

  const handoff = await loadHandoff(state)
  if (handoff.status !== 'pending') throw new HttpError(409, 'already_used')

  const idToken = await exchangeCode(code, redirectUri)
  const line = await verifyIdToken(idToken, handoff.nonce)
  const userId = await findOrCreateUser(line)

  // 同一個瀏覽器：持有發起時的密鑰，直接登入
  if (typeof secret === 'string' && (await sha256(secret)) === handoff.secret_hash) {
    return { status: 'signed_in', session: await finishHandoff(handoff.id, userId) }
  }

  // 不同的瀏覽器（iOS 主畫面 app → Safari）：等原本的 app 來領取
  if (sameNetwork(handoff.start_ip, clientIp(req))) {
    await admin.from('login_handoffs').update({ status: 'ready', user_id: userId }).eq('id', handoff.id)
    return { status: 'ready' }
  }

  const loginCode = randomCode()
  await admin
    .from('login_handoffs')
    .update({ status: 'needs_code', user_id: userId, code_hash: await sha256(loginCode) })
    .eq('id', handoff.id)
  return { status: 'needs_code', loginCode }
}

async function claim(body: Record<string, unknown>) {
  const { handoffId, secret, loginCode } = body
  if (typeof secret !== 'string') throw new HttpError(400, 'missing_parameters')

  const handoff = await loadHandoff(handoffId)
  if ((await sha256(secret)) !== handoff.secret_hash) throw new HttpError(403, 'invalid_secret')

  if (handoff.status === 'pending') return { status: 'pending' }
  if (handoff.status === 'ready') {
    return { status: 'signed_in', session: await finishHandoff(handoff.id, handoff.user_id!) }
  }

  // needs_code
  if (typeof loginCode !== 'string') return { status: 'needs_code' }
  if ((await sha256(loginCode.trim())) !== handoff.code_hash) {
    const attempts = handoff.code_attempts + 1
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await admin.from('login_handoffs').delete().eq('id', handoff.id)
      throw new HttpError(410, 'expired')
    }
    await admin.from('login_handoffs').update({ code_attempts: attempts }).eq('id', handoff.id)
    return { status: 'wrong_code' }
  }
  return { status: 'signed_in', session: await finishHandoff(handoff.id, handoff.user_id!) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // 健康檢查：只回報設定是否齊全，不回傳任何值
  if (req.method === 'GET') {
    return json({
      configured: Boolean(LINE_CHANNEL_ID && LINE_CHANNEL_SECRET && SUPABASE_URL && SERVICE_ROLE_KEY),
    })
  }
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'invalid_body' }, 400)
  }

  try {
    switch (body.action) {
      case 'start':
        return json(await start(req, body))
      case 'callback':
        return json(await callback(req, body))
      case 'claim':
        return json(await claim(body))
      default:
        return json({ error: 'unknown_action' }, 400)
    }
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.code }, err.status)
    console.error(err)
    return json({ error: 'server_error' }, 500)
  }
})
