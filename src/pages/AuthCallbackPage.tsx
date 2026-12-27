import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { handleLineCallback, type CallbackError } from '../auth/line'

const messages: Record<CallbackError, string> = {
  cancelled: '已取消 LINE 登入。',
  state_missing:
    '登入是在另一個瀏覽器完成的。如果你是從主畫面的「拆帳」開始登入，請回到主畫面 app 再試一次。',
  state_mismatch: '登入驗證失敗，請重新登入。',
  failed: '登入失敗，請稍後再試。',
}

export default function AuthCallbackPage() {
  const navigate = useNavigate()
  const [error, setError] = useState<CallbackError | null>(null)
  const started = useRef(false)

  useEffect(() => {
    // 授權碼只能用一次，避免開發模式下 effect 執行兩次
    if (started.current) return
    started.current = true
    handleLineCallback(window.location.search).then((result) => {
      if (result) setError(result)
      else navigate('/groups', { replace: true })
    })
  }, [navigate])

  return (
    <div className="login">
      {error ? (
        <>
          <p>{messages[error]}</p>
          <Link className="button secondary" to="/" replace>
            回到登入頁
          </Link>
        </>
      ) : (
        <p className="empty">登入中…</p>
      )}
    </div>
  )
}
