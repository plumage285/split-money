import { useEffect, useState } from 'react'
import { startLineLogin } from '../auth/line'
import {
  isAndroid,
  isIOS,
  isLineInAppBrowser,
  isMobile,
  isStandalone,
  reopenInExternalBrowser,
} from '../auth/platform'

const SKIP_INSTALL_KEY = 'skip-install-guide'

export default function LoginPage() {
  const [skipInstall, setSkipInstall] = useState(
    () => localStorage.getItem(SKIP_INSTALL_KEY) === '1',
  )

  useEffect(() => {
    if (isLineInAppBrowser) reopenInExternalBrowser()
  }, [])

  if (isLineInAppBrowser) {
    return (
      <div className="login">
        <h1>拆帳</h1>
        <p>LINE 內建瀏覽器無法安裝 app，正在改用手機的瀏覽器開啟…</p>
        <button className="button secondary" onClick={reopenInExternalBrowser}>
          用瀏覽器開啟
        </button>
      </div>
    )
  }

  // 手機上還沒加入主畫面：先引導安裝，再登入（iOS 的瀏覽器和主畫面 app 登入狀態不共用）
  if (isMobile && !isStandalone() && !skipInstall) {
    return (
      <div className="login">
        <h1>先把拆帳加入主畫面</h1>
        <p className="empty">加入後從主畫面打開，就能像 app 一樣使用，也能離線記帳。</p>
        {isIOS && (
          <ol className="steps">
            <li>點 Safari 下方的「分享」按鈕 <span aria-hidden="true">⬆️</span></li>
            <li>選「加入主畫面」</li>
            <li>從主畫面打開「拆帳」，再用 LINE 登入</li>
          </ol>
        )}
        {isAndroid && (
          <ol className="steps">
            <li>點 Chrome 右上角的選單 <span aria-hidden="true">⋮</span></li>
            <li>選「加到主畫面」或「安裝應用程式」</li>
            <li>從主畫面打開「拆帳」，再用 LINE 登入</li>
          </ol>
        )}
        <button
          className="link-button"
          onClick={() => {
            localStorage.setItem(SKIP_INSTALL_KEY, '1')
            setSkipInstall(true)
          }}
        >
          先在瀏覽器中使用
        </button>
      </div>
    )
  }

  return (
    <div className="login">
      <h1>拆帳</h1>
      <p className="empty">朋友出遊、聚會的記帳與分帳</p>
      <button className="button line" onClick={startLineLogin}>
        用 LINE 登入
      </button>
    </div>
  )
}
