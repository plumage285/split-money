import { useState } from 'react'
import { isIOS, isMobile, isStandalone } from '../auth/platform'

const DISMISS_KEY = 'install-banner-dismissed'

/** 已登入但還在手機瀏覽器中使用：提示加入主畫面 */
export default function InstallBanner() {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1')
  if (!isMobile || isStandalone() || dismissed) return null

  return (
    <div className="install-banner">
      <span className="grow">
        {isIOS
          ? '點 Safari 的「分享」→「加入主畫面」，像 app 一樣使用，也能離線記帳。'
          : '在 Chrome 選單選「加到主畫面」，像 app 一樣使用，也能離線記帳。'}
        {isIOS && ' 從主畫面打開後需要再登入一次。'}
      </span>
      <button
        className="link-button"
        onClick={() => {
          localStorage.setItem(DISMISS_KEY, '1')
          setDismissed(true)
        }}
      >
        知道了
      </button>
    </div>
  )
}
