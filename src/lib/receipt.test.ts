import { describe, expect, it } from 'vitest'
import { notesWithItems, receiptErrorMessage, ReceiptScanError, resetHint } from './receipt'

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

describe('明細寫進備註', () => {
  const items = [
    { name: '醤油ラーメン', translation: '醬油拉麵', quantity: 1, amount: 980 },
    { name: '生ビール', translation: '生啤酒', quantity: 2, amount: 1200 },
    { name: '珍珠奶茶', translation: null, quantity: 1, amount: 60 },
  ]

  it('一行一個品項，原文附翻譯，數量大於 1 才寫', () => {
    expect(notesWithItems('', items, 2240, 'JPY')).toEqual({
      note: '醤油ラーメン（醬油拉麵） ¥980\n生ビール（生啤酒） ×2 ¥1,200\n珍珠奶茶 ¥60',
      added: 3,
    })
  })

  it('接在原本的備註後面', () => {
    expect(notesWithItems('兩人一起點的\n', items.slice(0, 1), 980, 'JPY')?.note).toBe(
      '兩人一起點的\n醤油ラーメン（醬油拉麵） ¥980',
    )
  })

  it('加總跟總金額不同時，最後多一行提示', () => {
    expect(notesWithItems('', items, 2500, 'JPY')?.note.split('\n').at(-1)).toBe(
      '明細加總 ¥2,240，跟總金額 ¥2,500 不一樣，可能有折扣、稅或服務費',
    )
  })

  it('超過 500 字時只放得下的品項，寫「…等 N 項」，差額照樣保留', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: `とても長い商品の名前その${i + 1}`,
      translation: `很長的商品名稱第${i + 1}個`,
      quantity: 1,
      amount: 100,
    }))
    const r = notesWithItems('原本的備註', many, 5000, 'JPY')!
    expect(r.note.length).toBeLessThanOrEqual(500)
    expect(r.added).toBeLessThan(40)
    const lines = r.note.split('\n')
    expect(lines[0]).toBe('原本的備註')
    expect(lines.at(-2)).toBe(`…等 ${40 - r.added} 項`)
    expect(lines.at(-1)).toContain('明細加總 ¥4,000')
  })

  it('沒有品項時不動備註', () => {
    expect(notesWithItems('原本', [], 100, 'TWD')).toBeNull()
  })
})
