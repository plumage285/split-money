import { describe, expect, it } from 'vitest'
import {
  receiptErrorMessage,
  receiptItems,
  ReceiptScanError,
  resetHint,
  type ReceiptItem,
} from './receipt'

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

  it('Gemini 忙碌時請使用者稍後再試', () => {
    expect(receiptErrorMessage(new ReceiptScanError('busy'))).toEqual({
      kind: 'info',
      text: '掃描服務暫時忙碌，請稍後再試',
    })
  })

  it('不認得的錯誤顯示一般的失敗訊息', () => {
    expect(receiptErrorMessage(new ReceiptScanError('failed')).text).toContain('收據掃描失敗')
  })
})

describe('明細轉成品項', () => {
  const items: ReceiptItem[] = [
    { name: '醤油ラーメン', translation: '醬油拉麵', quantity: 1, amount: 980 },
    { name: '生ビール', translation: '生啤酒', quantity: 2, amount: 1200 },
    { name: '餃子', translation: null, quantity: 1, amount: 450 },
    { name: '割引', translation: '折扣', quantity: 1, amount: -100 },
  ]

  it('數量大於 1 寫在品名後面，預設大家分，負的金額不列', () => {
    expect(receiptItems(items)).toEqual([
      { name: '醤油ラーメン', translation: '醬油拉麵', amount: 980, people: null },
      { name: '生ビール ×2', translation: '生啤酒', amount: 1200, people: null },
      { name: '餃子', translation: null, amount: 450, people: null },
    ])
  })

  it('最多 40 項', () => {
    const many = Array.from({ length: 45 }, (_, k) => ({ ...items[0], name: `品項 ${k}` }))
    expect(receiptItems(many)).toHaveLength(40)
  })
})
