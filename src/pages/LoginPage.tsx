import { useCallback, useEffect, useRef, useState } from 'react'
import {
  beginLineLogin,
  claimPendingLogin,
  clearPendingLogin,
  getPendingLogin,
  isPreparedLoginFresh,
  prepareLineLogin,
  type PreparedLogin,
} from '../auth/line'
import {
  isAndroid,
  isIOS,
  isLineInAppBrowser,
  isMobile,
  isStandalone,
  reopenInExternalBrowser,
} from '../auth/platform'

const SKIP_INSTALL_KEY = 'skip-install-guide'
const POLL_INTERVAL_MS = 2000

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
            <li>
              點 Safari 下方的「分享」按鈕 <span aria-hidden="true">⬆️</span>
            </li>
            <li>選「加入主畫面」</li>
            <li>從主畫面打開「拆帳」，再用 LINE 登入</li>
          </ol>
        )}
        {isAndroid && (
          <ol className="steps">
            <li>
              點 Chrome 右上角的選單 <span aria-hidden="true">⋮</span>
            </li>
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

  return <LineLogin />
}

type WaitState = 'waiting' | 'needs_code' | 'wrong_code' | 'failed'

export function LineLogin() {
  const [prepared, setPrepared] = useState<PreparedLogin | null>(null)
  const [prepareFailed, setPrepareFailed] = useState(false)
  const [waiting, setWaiting] = useState<WaitState | null>(() =>
    getPendingLogin() ? 'waiting' : null,
  )
  const [expiredNotice, setExpiredNotice] = useState(false)

  // 預先準備登入，按下按鈕時才能同步開啟 LINE
  const prepare = useCallback(async () => {
    const result = await prepareLineLogin()
    setPrepareFailed(!result)
    if (result) setPrepared(result)
  }, [])

  useEffect(() => {
    if (waiting) return
    // prepare 內的 setState 都在 await 之後，不會同步觸發重新渲染
    // oxlint-disable-next-line react/set-state-in-effect
    prepare()
    // 準備好的登入有時效，定期換新
    const timer = setInterval(prepare, 3 * 60 * 1000)
    return () => clearInterval(timer)
  }, [waiting, prepare])

  const onLogin = () => {
    if (!prepared || !isPreparedLoginFresh(prepared)) {
      prepare()
      return
    }
    setExpiredNotice(false)
    beginLineLogin(prepared)
    setPrepared(null)
    setWaiting('waiting')
  }

  const cancel = () => {
    clearPendingLogin()
    setWaiting(null)
  }

  if (waiting) {
    return (
      <WaitingForLogin
        state={waiting}
        setState={setWaiting}
        onExpired={() => {
          setExpiredNotice(true)
          setWaiting(null)
        }}
        onCancel={cancel}
      />
    )
  }

  return (
    <div className="login">
      <h1>拆帳</h1>
      <p className="empty">朋友出遊、聚會的記帳與分帳</p>
      {expiredNotice && <p className="notice">登入逾時了，請再按一次登入。</p>}
      <button className="button line" onClick={onLogin} disabled={!prepared}>
        {prepared ? '用 LINE 登入' : '準備中…'}
      </button>
      {prepareFailed && (
        <button className="link-button" onClick={prepare}>
          無法連線，點這裡重試
        </button>
      )}
    </div>
  )
}

function WaitingForLogin({
  state,
  setState,
  onExpired,
  onCancel,
}: {
  state: WaitState
  setState: (s: WaitState) => void
  onExpired: () => void
  onCancel: () => void
}) {
  const [code, setCode] = useState('')
  const busy = useRef(false)

  // 回到 app 時，自動向伺服器領取在 Safari 完成的登入
  const poll = useCallback(async () => {
    if (busy.current || document.visibilityState !== 'visible') return
    busy.current = true
    const result = await claimPendingLogin()
    busy.current = false
    if (result === 'expired') onExpired()
    else if (result === 'needs_code') setState('needs_code')
    else if (result === 'failed') setState('failed')
    // signed_in：AuthProvider 會收到登入狀態，自動切換畫面
  }, [onExpired, setState])

  useEffect(() => {
    if (state !== 'waiting') return
    poll()
    const timer = setInterval(poll, POLL_INTERVAL_MS)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('focus', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('focus', poll)
    }
  }, [state, poll])

  const submitCode = async () => {
    if (busy.current) return
    busy.current = true
    const result = await claimPendingLogin(code)
    busy.current = false
    if (result === 'expired') onExpired()
    else if (result === 'wrong_code') setState('wrong_code')
    else if (result === 'failed') setState('failed')
  }

  if (state === 'needs_code' || state === 'wrong_code') {
    return (
      <div className="login">
        <h1>輸入登入碼</h1>
        <p className="empty">請輸入 Safari 畫面上顯示的 6 位數登入碼。</p>
        <input
          className="code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />
        {state === 'wrong_code' && <p className="notice">登入碼不正確，請再確認一次。</p>}
        <button className="button line" onClick={submitCode} disabled={code.length !== 6}>
          確認
        </button>
        <button className="link-button" onClick={onCancel}>
          取消，重新登入
        </button>
      </div>
    )
  }

  return (
    <div className="login">
      <h1>等待 LINE 登入…</h1>
      <p className="empty">在 LINE 完成登入後，回到這個 app 就會自動登入。</p>
      {state === 'failed' && (
        <p className="notice">
          登入時發生問題。{' '}
          <button className="link-button" onClick={() => setState('waiting')}>
            重試
          </button>
        </p>
      )}
      <button className="link-button" onClick={onCancel}>
        取消，重新登入
      </button>
    </div>
  )
}
