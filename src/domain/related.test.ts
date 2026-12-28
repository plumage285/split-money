import { describe, expect, it } from 'vitest'
import { isMyExpense, isMyRepayment } from './related'

const expense = (payer: string, splits: Record<string, number>, receivers: string[] = []) => ({
  payerPersonId: payer,
  splits,
  refunds: receivers.map((id) => ({ receivedByPersonId: id })),
})

describe('只看與我有關', () => {
  it('自己付款或有分攤的帳款', () => {
    expect(isMyExpense(expense('me', { a: 100 }), 'me')).toBe(true)
    expect(isMyExpense(expense('a', { me: 50, a: 50 }), 'me')).toBe(true)
  })

  it('和自己無關的帳款不列出', () => {
    expect(isMyExpense(expense('a', { a: 50, b: 50 }), 'me')).toBe(false)
  })

  it('退款是自己收的，那筆帳款和那筆退款都列出', () => {
    const e = expense('a', { a: 50, b: 50 }, ['me'])
    expect(isMyExpense(e, 'me')).toBe(true)
    expect(isMyExpense(e, 'me', { receivedByPersonId: 'me' })).toBe(true)
    expect(isMyExpense(e, 'me', { receivedByPersonId: 'b' })).toBe(false)
  })

  it('自己付出或收到的還款', () => {
    expect(isMyRepayment({ fromPersonId: 'me', toPersonId: 'a' }, 'me')).toBe(true)
    expect(isMyRepayment({ fromPersonId: 'a', toPersonId: 'me' }, 'me')).toBe(true)
    expect(isMyRepayment({ fromPersonId: 'a', toPersonId: 'b' }, 'me')).toBe(false)
  })
})
