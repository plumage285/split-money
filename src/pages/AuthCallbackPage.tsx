import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { handleLineCallback, type CallbackResult } from '../auth/line'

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
    handleLineCallback(window.location.search).then((r) => {
      if (r.kind === 'signed_in') navigate('/groups', { replace: true })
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
