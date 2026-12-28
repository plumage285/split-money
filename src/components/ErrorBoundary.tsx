import { Component, type ReactNode } from 'react'

/** 畫面出錯時顯示說明和重新整理按鈕，不要只剩一片空白 */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="login">
        <img src="/logo.png" alt="" width={72} height={72} className="brand-logo login-logo" />
        <h1>畫面出了點問題</h1>
        <p className="empty">重新整理通常就會恢復，記下的帳不會不見。</p>
        <p className="hint">{this.state.error.message}</p>
        <button className="button primary" onClick={() => window.location.assign('/groups')}>
          重新整理
        </button>
      </div>
    )
  }
}
