import { describe, expect, it } from 'vitest'
import { buildLedger } from './ledger'

describe('buildLedger', () => {
  it('算出總花費、每人付了多少、花費和淨額', () => {
    const ledger = buildLedger(
      ['A', 'B', 'C'],
      [
        { id: 'e1', payerPersonId: 'A', amount: 100, splits: { A: 34, B: 33, C: 33 } },
        // A 代墊 100，只有 B、C 使用
        { id: 'e2', payerPersonId: 'A', amount: 100, splits: { B: 50, C: 50 } },
      ],
      [{ fromPersonId: 'B', toPersonId: 'A', amount: 83 }],
    )
    expect(ledger.total).toBe(200)
    expect(ledger.paid).toEqual({ A: 200, B: 0, C: 0 })
    expect(ledger.share).toEqual({ A: 34, B: 83, C: 83 })
    expect(ledger.balances).toEqual({ A: 83, B: 0, C: -83 })
    expect(ledger.settlement.external).toEqual([{ fromId: 'C', toId: 'A', amount: 83 }])
  })

  it('帳款中出現不在成員名單的人時，仍然能計算', () => {
    const ledger = buildLedger(
      ['A'],
      [{ id: 'e1', payerPersonId: 'A', amount: 10, splits: { X: 10 } }],
      [],
    )
    expect(ledger.balances).toEqual({ A: 10, X: -10 })
  })

  it('沒有任何紀錄時全部為 0', () => {
    const ledger = buildLedger(['A', 'B'], [], [])
    expect(ledger.total).toBe(0)
    expect(ledger.settlement.external).toEqual([])
  })
})
