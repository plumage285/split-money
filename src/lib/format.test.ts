import { describe, expect, it } from 'vitest'
import { formatMoney, formatSigned, formatWithCode } from './format'

describe('金額格式', () => {
  it('台幣一律顯示 NT$', () => {
    expect(formatMoney(1234, 'TWD')).toBe('NT$1,234')
    expect(formatSigned(-500, 'TWD')).toBe('-NT$500')
    expect(formatSigned(500, 'TWD')).toBe('+NT$500')
  })

  it('外幣顯示代碼和符號', () => {
    expect(formatWithCode(3000, 'JPY')).toBe('JPY ¥3,000')
    expect(formatWithCode(12.5, 'USD')).toBe('USD $12.5')
    expect(formatWithCode(1000, 'KRW')).toBe('KRW ₩1,000')
  })

  it('結算幣別是外幣時也有符號', () => {
    expect(formatMoney(3000, 'JPY')).toBe('¥3,000')
  })
})
