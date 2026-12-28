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
import Brand from '../components/Brand'
import Icon, { type IconName } from '../components/Icon'

function Feature({
  icon,
  tone,
  title,
  children,
}: {
  icon: IconName
  tone: 'green' | 'blue' | 'yellow'
  title: string
  children: React.ReactNode
}) {
  return (
    <li className="feature">
      <span className={`feature-icon ${tone}`}>
        <Icon name={icon} size={20} stroke={1.6} />
      </span>
      <span>
        <strong>{title}</strong>
        <span className="hint block">{children}</span>
      </span>
    </li>
  )
}

function LineMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#FFFFFF"
        d="M12 3C6.5 3 2 6.6 2 11c0 3.9 3.5 7.2 8.3 7.9.3.1.8.2.9.5.1.3.1.7 0 1l-.1.9c0 .3-.2 1 .9.5s5.9-3.5 8.1-6C21.4 14.2 22 12.7 22 11c0-4.4-4.5-8-10-8z"
      />
    </svg>
  )
}

const SKIP_INSTALL_KEY = 'skip-install-guide'
const POLL_INTERVAL_MS = 2000

export default function LoginPage() {
  // 只在這次瀏覽略過，下次打開仍會提醒
  const [skipInstall, setSkipInstall] = useState(
    () => sessionStorage.getItem(SKIP_INSTALL_KEY) === '1',
  )

  useEffect(() => {
    if (isLineInAppBrowser) reopenInExternalBrowser()
  }, [])

  if (isLineInAppBrowser) {
    return (
      <div className="login">
        <h1>討債集團</h1>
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
        <h1>先把討債集團加入主畫面</h1>
        <p className="empty">加入後從主畫面打開，就能像 app 一樣使用，也能離線記帳。</p>
        {isIOS && (
          <ol className="steps">
            <li>
              點 Safari 下方的「分享」按鈕 <span aria-hidden="true">⬆️</span>
            </li>
            <li>選「加入主畫面」</li>
            <li>從主畫面打開「討債集團」，再用 LINE 登入</li>
          </ol>
        )}
        {isAndroid && (
          <ol className="steps">
            <li>
              點 Chrome 右上角的選單 <span aria-hidden="true">⋮</span>
            </li>
            <li>選「加到主畫面」或「安裝應用程式」</li>
            <li>從主畫面打開「討債集團」，再用 LINE 登入</li>
          </ol>
        )}
        <button
          className="link-button"
          onClick={() => {
            sessionStorage.setItem(SKIP_INSTALL_KEY, '1')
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
    <div className="landing">
      <header className="landing-top">
        <Brand />
      </header>
      <div className="landing-art">
        <img className="landing-hero" src="/hero.svg" alt="一個人開心地拿著帳單和錢包" />
      </div>
      <div className="landing-body">
        <h1 className="landing-title">
          出去玩的帳，
          <br />
          交給我們算清楚
        </h1>
        <ul className="landing-features">
          <Feature icon="family" tone="green" title="家人一起算">
            同一家人合併結算，對外只要一個人付款或收款。
          </Feature>
          <Feature icon="plane" tone="blue" title="外幣也能記">
            日圓、美金都可以，自動帶入當天匯率換算成台幣。
          </Feature>
          <Feature icon="check" tone="yellow" title="分帳很簡單">
            記下誰付了錢，誰該給誰多少馬上算好。
          </Feature>
        </ul>
        <div className="landing-actions">
          {isMobile && !isStandalone() && (
            <p className="notice">
              {isIOS
                ? '建議先用 Safari「分享」→「加入主畫面」，再從主畫面打開登入。'
                : '建議先在 Chrome 選單選「加到主畫面」，再從主畫面打開登入。'}
            </p>
          )}
          {expiredNotice && <p className="notice">登入逾時了，請再按一次登入。</p>}
          <button className="button line" onClick={onLogin} disabled={!prepared}>
            <LineMark />
            {prepared ? '用 LINE 登入' : '準備中…'}
          </button>
          {prepareFailed && (
            <button className="link-button" onClick={prepare}>
              無法連線，點這裡重試
            </button>
          )}
          <p className="hint center">登入後名稱和大頭貼會先帶入 LINE 的設定，之後可以修改</p>
        </div>
      </div>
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
