import { describe, expect, it } from 'vitest'
import { buildLedger } from './ledger'
import { buildReport, reportMismatch, reportTotals, rowNets } from './report'

const pad = (n: number) => String(n).padStart(2, '0')
const t = (day: number, h = 12) => `2026-12-${pad(day)}T${pad(h)}:00:00+08:00`
const even = (amount: number, ids: string[]) => {
  const base = Math.floor(amount / ids.length)
  let rest = amount - base * ids.length
  return Object.fromEntries(ids.map((id) => [id, base + (rest-- > 0 ? 1 : 0)]))
}
const expense = (
  id: string,
  day: number,
  payer: string,
  amount: number,
  ids: string[],
  extra: Partial<Parameters<typeof buildReport>[1][number]> = {},
) => ({
  id,
  title: id,
  category: 'food',
  occurredAt: t(day),
  createdAt: t(day),
  payerPersonId: payer,
  amount,
  amountOriginal: amount,
  currency: 'TWD',
  exchangeRate: 1,
  splits: even(amount, ids),
  refunds: [],
  ...extra,
})

const people = ['a', 'b', 'c', 'd']

describe('buildReport', () => {
  const expenses = [
    expense('機票', 24, 'a', 48000, ['a', 'b', 'c']),
    expense('車票', 25, 'b', 10000, people, {
      currency: 'JPY',
      amountOriginal: 50000,
      exchangeRate: 0.2,
      refunds: [
        {
          id: 'r1',
          receivedByPersonId: 'd',
          amount: 1001,
          amountOriginal: 5005,
          occurredAt: t(27),
          createdAt: t(27),
        },
        {
          id: 'r2',
          receivedByPersonId: 'b',
          amount: 999,
          amountOriginal: 4995,
          occurredAt: t(28),
          createdAt: t(28),
        },
      ],
    }),
    expense('晚餐', 26, 'c', 1001, ['c', 'd', 'a']),
  ]
  const repayments = [
    {
      id: 'p1',
      fromPersonId: 'b',
      toPersonId: 'a',
      amount: 5000,
      occurredAt: t(26, 9),
      createdAt: t(26),
    },
  ]
  const report = buildReport(people, expenses, repayments, 'TWD')

  it('依時間由舊到新排列，退款和還款各自一列', () => {
    expect(report.rows.map((r) => r.id)).toEqual(['機票', '車票', 'p1', '晚餐', 'r1', 'r2'])
    expect(report.rows.map((r) => r.kind)).toEqual([
      'expense',
      'expense',
      'repayment',
      'expense',
      'refund',
      'refund',
    ])
  })

  it('每個人的淨額等於結算用的淨額', () => {
    const ledger = buildLedger(
      people,
      expenses.map((e) => ({ ...e, refunds: e.refunds })),
      repayments,
    )
    expect(report.totals.net).toEqual(ledger.balances)
  })

  it('退款是負的金額，付款人是收到的人，扣回的份額加總等於退款', () => {
    const r1 = report.rows.find((r) => r.id === 'r1')!
    expect(r1.payerId).toBe('d')
    expect(r1.amount).toBe(-1001)
    expect(r1.original).toEqual({ amount: -5005, currency: 'JPY' })
    expect(Object.values(r1.shares).reduce((a, b) => a + b, 0)).toBe(-1001)
    const r2 = report.rows.find((r) => r.id === 'r2')!
    expect(Object.values(r2.shares).reduce((a, b) => a + b, 0)).toBe(-999)
  })

  it('還款列記下付款人和收款人', () => {
    const p1 = report.rows.find((r) => r.id === 'p1')!
    expect(p1.payerId).toBe('b')
    expect(p1.shares).toEqual({ a: 5000 })
  })

  it('每一列的淨額變化加起來是 0，每一欄加起來是淨額', () => {
    const sums: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 }
    for (const row of report.rows) {
      const nets = rowNets(row, report.personIds)
      expect(Object.values(nets).reduce((a, b) => a + b, 0)).toBe(0)
      for (const id of people) sums[id] += nets[id]
    }
    expect(sums).toEqual(report.totals.net)
    expect(reportMismatch(report.totals)).toBe(0)
  })

  it('篩選後的合計只算看得到的列', () => {
    const only = report.rows.filter((r) => r.kind === 'repayment')
    const totals = reportTotals(only, report.personIds)
    expect(totals.total).toBe(0)
    expect(totals.paid.b).toBe(0)
    expect(totals.owed.a).toBe(0)
    expect(totals.repaid).toEqual({ a: -5000, b: 5000, c: 0, d: 0 })
    expect(totals.net).toEqual({ a: -5000, b: 5000, c: 0, d: 0 })
  })

  it('代墊合計和分攤合計不含還款', () => {
    const noRepay = reportTotals(
      report.rows.filter((r) => r.kind !== 'repayment'),
      report.personIds,
    )
    expect(report.totals.paid).toEqual(noRepay.paid)
    expect(report.totals.owed).toEqual(noRepay.owed)
    expect(report.totals.total).toBe(noRepay.total)
  })

  it('紀錄裡出現、但不在成員名單的人接在後面', () => {
    const r = buildReport(['a'], [expense('x', 1, 'a', 100, ['a', 'z'])], [], 'TWD')
    expect(r.personIds).toEqual(['a', 'z'])
  })
})
