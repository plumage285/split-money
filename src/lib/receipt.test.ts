import { describe, expect, it } from 'vitest'
import { receiptErrorMessage, ReceiptScanError, resetHint } from './receipt'

describe('收據辨識提示', () => {
  it('次數用完：寫出每人每天幾次和重置時間', () => {
    const m = receiptErrorMessage(new ReceiptScanError('limit_reached', 8))
    expect(m.text).toBe('今天的收據掃描次數用完了（每人每天 8 次），請手動輸入')
    expect(m.sub).toMatch(/後可以再掃描$/)
  })

  it('重置時間是下一個台灣時間午夜', () => {
    // 台灣時間 12/29 10:00 → 下一次是台灣時間 12/30 00:00（UTC 12/29 16:00）
    const hint = resetHint(new Date('2026-12-29T02:00:00Z'))
    const next = new Date('2026-12-29T16:00:00Z')
    const hh = String(next.getHours()).padStart(2, '0')
    expect(hint).toContain(`${hh}:00 後可以再掃描`)
  })

  it('不認得的錯誤顯示一般的失敗訊息', () => {
    expect(receiptErrorMessage(new ReceiptScanError('failed')).text).toContain('收據掃描失敗')
  })
})
