export function inviteUrl(token: string) {
  // LINE 內建瀏覽器無法安裝 app，要求改用系統瀏覽器開啟（SPEC 3.3）
  return `${window.location.origin}/join/${token}?openExternalBrowser=1`
}

const REDIRECT_KEY = 'post-login-redirect'

/** 未登入時打開邀請連結：記住要回去的頁面，登入後再導回（SPEC 5.4） */
export function rememberRedirect(path: string) {
  localStorage.setItem(REDIRECT_KEY, path)
}

export function takeRedirect(): string | null {
  const path = localStorage.getItem(REDIRECT_KEY)
  localStorage.removeItem(REDIRECT_KEY)
  return path
}
