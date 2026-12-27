import { LINE_CHANNEL_ID } from '../config'
import { supabase } from '../lib/supabase'

const STATE_KEY = 'line-login-state'
const NONCE_KEY = 'line-login-nonce'

export function callbackUrl() {
  return `${window.location.origin}/auth/callback`
}

function randomString() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 導向 LINE 授權頁 */
export function startLineLogin() {
  const state = randomString()
  const nonce = randomString()
  localStorage.setItem(STATE_KEY, state)
  localStorage.setItem(NONCE_KEY, nonce)

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: LINE_CHANNEL_ID,
    redirect_uri: callbackUrl(),
    state,
    scope: 'profile openid',
    nonce,
  })
  window.location.assign(`https://access.line.me/oauth2/v2.1/authorize?${params}`)
}

export type CallbackError =
  /** 使用者在 LINE 頁面取消 */
  | 'cancelled'
  /** 找不到登入前存的 state：通常是登入在別的瀏覽器（例如 Safari 而不是主畫面 app）完成 */
  | 'state_missing'
  | 'state_mismatch'
  | 'failed'

/** 處理 LINE 回呼：驗證 state，交給伺服器換成 Supabase session */
export async function handleLineCallback(search: string): Promise<CallbackError | null> {
  const params = new URLSearchParams(search)
  const savedState = localStorage.getItem(STATE_KEY)
  const nonce = localStorage.getItem(NONCE_KEY)
  localStorage.removeItem(STATE_KEY)
  localStorage.removeItem(NONCE_KEY)

  if (params.get('error')) return 'cancelled'
  const code = params.get('code')
  if (!code) return 'failed'
  if (!savedState || !nonce) return 'state_missing'
  if (params.get('state') !== savedState) return 'state_mismatch'

  const { data, error } = await supabase.functions.invoke('line-auth', {
    body: { code, redirectUri: callbackUrl(), nonce },
  })
  if (error || !data?.access_token) return 'failed'

  const { error: sessionError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  })
  return sessionError ? 'failed' : null
}
