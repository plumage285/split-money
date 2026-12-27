import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/supabase', () => ({ supabase: {} }))
const { rateBetween } = await import('./rates')

const table = {
  date: '2026-12-27',
  base: 'USD',
  rates: { USD: 1, TWD: 33.034332, JPY: 161.918156 },
}

describe('rateBetween', () => {
  it('同幣別是 1', () => {
    expect(rateBetween(table, 'TWD', 'TWD')).toBe(1)
    expect(rateBetween(null, 'TWD', 'TWD')).toBe(1)
  })

  it('用兩個幣別對 base 的匯率交叉換算，取到小數第 8 位', () => {
    expect(rateBetween(table, 'JPY', 'TWD')).toBe(0.2040187)
    expect(rateBetween(table, 'USD', 'TWD')).toBe(33.034332)
    expect(rateBetween(table, 'TWD', 'USD')).toBe(0.03027154)
  })

  it('沒有資料時回傳 null，讓使用者手動輸入', () => {
    expect(rateBetween(table, 'XYZ', 'TWD')).toBeNull()
    expect(rateBetween(undefined, 'JPY', 'TWD')).toBeNull()
  })
})
