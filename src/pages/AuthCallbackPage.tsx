import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { handleLineCallback, type CallbackResult } from '../auth/line'
import { takeRedirect } from '../lib/invite'

// 登入成功時畫面會從未登入切換到已登入，這個頁面會再出現一次。
// 授權碼只能用一次，所以結果和要導向的頁面只算一次，兩次都用同一份。
let handled: { search: string; promise: Promise<{ result: CallbackResult; to: string }> } | null =
  null

function handleOnce(search: string) {
  if (handled?.search !== search) {
    handled = {
      search,
      promise: handleLineCallback(search).then((result) => ({
        result,
        to: result.kind === 'signed_in' ? (takeRedirect() ?? '/groups') : '/groups',
      })),
    }
  }
  return handled.promise
}

const errorMessages = {
  cancelled: '已取消 LINE 登入。',
  expired: '登入逾時了，請回到 app 重新登入。',
  failed: '登入失敗，請稍後再試。',
}

export default function AuthCallbackPage() {
  const navigate = useNavigate()
  const [result, setResult] = useState<CallbackResult | null>(null)
  const started = useRef(false)

  useEffect(() => {
    // 授權碼只能用一次，避免開發模式下 effect 執行兩次
    if (started.current) return
    started.current = true
    handleOnce(window.location.search).then(({ result: r, to }) => {
      if (r.kind === 'signed_in') navigate(to, { replace: true })
      else setResult(r)
    })
  }, [navigate])

  if (!result) {
    return (
      <div className="login">
        <p className="empty">登入中…</p>
      </div>
    )
  }

  if (result.kind === 'handed_off') {
    return (
      <div className="login">
        <img src="/logo.png" alt="" width={88} height={88} className="brand-logo login-logo" />
        <h1>登入成功</h1>
        <p>請回到主畫面的「討債集團」app，會自動完成登入。</p>
        <p className="empty">這個頁面可以關閉了。</p>
      </div>
    )
  }

  if (result.kind === 'show_code') {
    return (
      <div className="login">
        <h1>還差一步</h1>
        <p>請回到主畫面的「討債集團」app，輸入這組登入碼：</p>
        <div className="login-code">{result.loginCode}</div>
        <p className="empty">登入碼 5 分鐘內有效。</p>
      </div>
    )
  }

  if (result.kind === 'error') {
    return (
      <div className="login">
        <p>{errorMessages[result.reason]}</p>
        <Link className="button secondary" to="/" replace>
          回到登入頁
        </Link>
      </div>
    )
  }

  return null
}
