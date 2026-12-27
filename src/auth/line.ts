import { LINE_CHANNEL_ID, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../config'
import { supabase } from '../lib/supabase'
import { isIOS, isStandalone } from './platform'

/**
 * LINE 登入與自動轉交（SPEC 3.1、3.3）
 *
 * iOS 主畫面 app 發起登入後，LINE app 會把使用者導到 Safari 完成登入，
 * Safari 和主畫面 app 的儲存空間不共用，所以由伺服器轉交：
 * app 發起時登記一筆等待中的登入並保留密鑰，Safari 完成後，app 用密鑰領取 session。
 */

const PENDING_KEY = 'line-login-pending'
const HANDOFF_TTL_MS = 5 * 60 * 1000

export interface PendingLogin {
  handoffId: string
  secret: string
  startedAt: number
}

export function callbackUrl() {
  return `${window.location.origin}/auth/callback`
}

function randomHex(bytes = 32) {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

interface ApiResult {
  ok: boolean
  data: Record<string, unknown>
}

async function callLineAuth(body: Record<string, unknown>): Promise<ApiResult> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/line-auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, data }
}

async function applySession(session: unknown) {
  const s = session as { access_token: string; refresh_token: string }
  const { error } = await supabase.auth.setSession(s)
  return !error
}

export function getPendingLogin(): PendingLogin | null {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as PendingLogin | null
    if (pending && Date.now() - pending.startedAt < HANDOFF_TTL_MS) return pending
  } catch {
    // 資料損毀就當作沒有
  }
  localStorage.removeItem(PENDING_KEY)
  return null
}

export function clearPendingLogin() {
  localStorage.removeItem(PENDING_KEY)
}

export interface PreparedLogin {
  pending: PendingLogin
  url: string
}

/**
 * 預先向伺服器登記一筆等待中的登入。
 * 在使用者按下按鈕前就準備好，按下時才能同步開啟新視窗（iOS 會擋掉非同步之後的 window.open）。
 */
export async function prepareLineLogin(): Promise<PreparedLogin | null> {
  const secret = randomHex()
  let result: ApiResult
  try {
    result = await callLineAuth({ action: 'start', secretHash: await sha256(secret) })
  } catch {
    return null
  }
  if (!result.ok) return null

  const pending: PendingLogin = {
    handoffId: result.data.handoffId as string,
    secret,
    startedAt: Date.now(),
  }
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: LINE_CHANNEL_ID,
    redirect_uri: callbackUrl(),
    state: pending.handoffId,
    scope: 'profile openid',
    nonce: result.data.nonce as string,
  })
  return { pending, url: `https://access.line.me/oauth2/v2.1/authorize?${params}` }
}

/** 準備好的登入還能用多久（留 1 分鐘緩衝） */
export function isPreparedLoginFresh(prepared: PreparedLogin) {
  return Date.now() - prepared.pending.startedAt < HANDOFF_TTL_MS - 60 * 1000
}

/** 使用者按下登入：必須在點擊事件中同步呼叫 */
export function beginLineLogin(prepared: PreparedLogin) {
  localStorage.setItem(PENDING_KEY, JSON.stringify(prepared.pending))
  // iOS 主畫面 app：在新視窗開啟，讓 app 本身留在登入頁，回來時能繼續領取
  if (isIOS && isStandalone()) window.open(prepared.url, '_blank')
  else window.location.assign(prepared.url)
}

export type CallbackResult =
  | { kind: 'signed_in' }
  /** 登入在別的瀏覽器完成，請使用者回到原本的 app */
  | { kind: 'handed_off' }
  /** 同上，但網路位置不符，需要在 app 輸入登入碼 */
  | { kind: 'show_code'; loginCode: string }
  | { kind: 'error'; reason: 'cancelled' | 'expired' | 'failed' }

/** 處理 LINE 導回的回呼頁 */
export async function handleLineCallback(search: string): Promise<CallbackResult> {
  const params = new URLSearchParams(search)
  if (params.get('error')) {
    clearPendingLogin()
    return { kind: 'error', reason: 'cancelled' }
  }
  const code = params.get('code')
  const state = params.get('state')
  if (!code || !state) return { kind: 'error', reason: 'failed' }

  const pending = getPendingLogin()
  const sameBrowser = pending?.handoffId === state

  const { ok, data } = await callLineAuth({
    action: 'callback',
    code,
    state,
    redirectUri: callbackUrl(),
    secret: sameBrowser ? pending.secret : undefined,
  })
  if (!ok) {
    return { kind: 'error', reason: data.error === 'expired' ? 'expired' : 'failed' }
  }

  if (data.status === 'signed_in') {
    clearPendingLogin()
    return (await applySession(data.session))
      ? { kind: 'signed_in' }
      : { kind: 'error', reason: 'failed' }
  }
  if (data.status === 'needs_code')
    return { kind: 'show_code', loginCode: data.loginCode as string }
  return { kind: 'handed_off' }
}

export type ClaimResult =
  'signed_in' | 'pending' | 'needs_code' | 'wrong_code' | 'expired' | 'failed'

/** 原本的 app 向伺服器領取 Safari 完成的登入 */
export async function claimPendingLogin(loginCode?: string): Promise<ClaimResult> {
  const pending = getPendingLogin()
  if (!pending) return 'expired'

  let result: ApiResult
  try {
    result = await callLineAuth({
      action: 'claim',
      handoffId: pending.handoffId,
      secret: pending.secret,
      loginCode,
    })
  } catch {
    return 'pending' // 網路暫時中斷，下次再試
  }
  const { ok, data } = result
  if (!ok) {
    if (data.error === 'expired' || data.error === 'invalid_secret') {
      clearPendingLogin()
      return 'expired'
    }
    return 'failed'
  }
  if (data.status === 'signed_in') {
    clearPendingLogin()
    return (await applySession(data.session)) ? 'signed_in' : 'failed'
  }
  return data.status as ClaimResult
}
