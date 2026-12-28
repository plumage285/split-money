import { describe, expect, it } from 'vitest'
import { buildLedger } from './ledger'
import { allocateRefund, netSplits } from './refunds'

describe('allocateRefund', () => {
  it('依份額比例分配，多出的 1 元給餘數最大的人（和伺服器的測試相同）', () => {
    expect(allocateRefund(100, 1000, { a: 334, b: 333, c: 333 })).toEqual({ a: 34, b: 33, c: 33 })
  })

  it('餘數相同時依 id 排序', () => {
    expect(allocateRefund(1, 3, { c: 1, a: 1, b: 1 })).toEqual({ a: 1, b: 0, c: 0 })
  })

  it('全額退款時每個人的份額歸零', () => {
    expect(netSplits(1000, 1000, { a: 334, b: 333, c: 333 })).toEqual({ a: 0, b: 0, c: 0 })
  })

  it('分配加總等於退款金額', () => {
    const back = allocateRefund(58217, 58217, { a: 11645, b: 11643, c: 11643, d: 11643, e: 11643 })
    expect(Object.values(back).reduce((s, v) => s + v, 0)).toBe(58217)
  })
})

describe('buildLedger 加上退款', () => {
  it('大家已經還錢後全額退給代墊的人：代墊的人要把錢退給其他人', () => {
    const ledger = buildLedger(
      ['A', 'B', 'C'],
      [
        {
          id: 'e1',
          payerPersonId: 'A',
          amount: 1000,
          splits: { A: 334, B: 333, C: 333 },
          refunds: [{ receivedByPersonId: 'A', amount: 1000 }],
        },
      ],
      [
        { fromPersonId: 'B', toPersonId: 'A', amount: 333 },
        { fromPersonId: 'C', toPersonId: 'A', amount: 333 },
      ],
    )
    expect(ledger.total).toBe(0)
    expect(ledger.share).toEqual({ A: 0, B: 0, C: 0 })
    expect(ledger.balances).toEqual({ A: -666, B: 333, C: 333 })
  })

  it('退款給沒有代墊的人：那個人手上多了錢', () => {
    const ledger = buildLedger(
      ['A', 'B'],
      [
        {
          id: 'e1',
          payerPersonId: 'A',
          amount: 100,
          splits: { A: 50, B: 50 },
          refunds: [{ receivedByPersonId: 'B', amount: 40 }],
        },
      ],
      [],
    )
    // A 付 100、B 收到 40；兩人各花 30
    expect(ledger.paid).toEqual({ A: 100, B: -40 })
    expect(ledger.share).toEqual({ A: 30, B: 30 })
    expect(ledger.balances).toEqual({ A: 70, B: -70 })
  })
})
