import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { isLineInAppBrowser, reopenInExternalBrowser } from '../auth/platform'
import { rememberRedirect } from '../lib/invite'
import { LineLogin } from './LoginPage'

/** 未登入時打開邀請連結：先登入，登入後自動回到邀請頁 */
export default function JoinLoggedOutPage() {
  const location = useLocation()

  useEffect(() => {
    if (isLineInAppBrowser) reopenInExternalBrowser()
    else rememberRedirect(location.pathname)
  }, [location.pathname])

  if (isLineInAppBrowser) {
    return (
      <div className="login">
        <p>正在改用手機的瀏覽器開啟…</p>
        <button className="button secondary" onClick={reopenInExternalBrowser}>
          用瀏覽器開啟
        </button>
      </div>
    )
  }

  return (
    <div>
      <p className="invite-banner">你收到一個群組邀請，用 LINE 登入後就能加入。</p>
      <LineLogin />
    </div>
  )
}
