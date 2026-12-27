// LINE 登入（SPEC 3.1）
// 前端拿到 LINE 的授權碼後呼叫這個函式：
// 1. 用授權碼向 LINE 換 ID token，並驗證
// 2. 找到或建立對應的 Supabase 使用者（第一次登入時建立 profile 和 person）
// 3. 發出 Supabase session（access token + refresh token）回傳給前端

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
    throw new Error(`LINE token exchange failed: ${data.error_description ?? res.status}`)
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
    throw new Error(`LINE ID token verification failed: ${data.error_description ?? res.status}`)
  }
  return data
}

/** 名稱已被使用時加上編號：「小明」→「小明 2」→「小明 3」（SPEC 5.12） */
async function insertProfileWithUniqueName(
  admin: SupabaseClient,
  userId: string,
  preferredName: string,
  avatarUrl: string | null,
) {
  const base = (preferredName.trim() || '新朋友').slice(0, MAX_NAME_LENGTH)
  for (let n = 1; n <= 100; n++) {
    const suffix = n === 1 ? '' : ` ${n}`
    const name = base.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix
    const { error } = await admin
      .from('profiles')
      .insert({ id: userId, display_name: name, avatar_url: avatarUrl })
    if (!error) return
    if (error.code !== '23505') throw error
    // 23505：名稱重複（或 profile 已存在）
    const { data: existing } = await admin.from('profiles').select('id').eq('id', userId).maybeSingle()
    if (existing) return
  }
  throw new Error('Could not find an available display name')
}

/** 找到 LINE 帳號對應的使用者；沒有就建立 */
async function findOrCreateUser(admin: SupabaseClient, line: LineProfile): Promise<string> {
  const email = `${line.sub.toLowerCase()}@line-users.invalid`

  const { data: identity } = await admin
    .from('line_identities')
    .select('user_id')
    .eq('line_user_id', line.sub)
    .maybeSingle()
  if (identity) return email

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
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

  return email
}

async function createSession(admin: SupabaseClient, email: string) {
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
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
  return data.session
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

  let body: { code?: string; redirectUri?: string; nonce?: string }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'invalid_body' }, 400)
  }
  const { code, redirectUri, nonce } = body
  if (!code || !redirectUri || !nonce) return json({ error: 'missing_parameters' }, 400)
  if (!ALLOWED_REDIRECT_URIS.has(redirectUri)) return json({ error: 'invalid_redirect_uri' }, 400)

  try {
    const idToken = await exchangeCode(code, redirectUri)
    const line = await verifyIdToken(idToken, nonce)

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const email = await findOrCreateUser(admin, line)
    const session = await createSession(admin, email)

    return json({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    })
  } catch (err) {
    console.error(err)
    return json({ error: 'login_failed' }, 401)
  }
})
