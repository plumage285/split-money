import { describe, expect, it } from 'vitest'
import {
  computeBalances,
  convertAmount,
  isSettled,
  settle,
  splitEvenly,
  type Expense,
  type Transfer,
} from './settlement'

/** 依照 splitEvenly 建立一筆帳款 */
function expense(payerId: string, amount: number, participantIds: string[]): Expense {
  return {
    paid: { [payerId]: amount },
    amount,
    splits: splitEvenly(amount, participantIds, payerId),
  }
}

/** 套用轉帳後，每個人的淨額都應該歸零 */
function applyTransfers(balances: Record<string, number>, transfers: Transfer[]) {
  const result = { ...balances }
  for (const t of transfers) {
    result[t.fromId] += t.amount
    result[t.toId] -= t.amount
  }
  return result
}

describe('convertAmount', () => {
  it('四捨五入到整數', () => {
    expect(convertAmount(12.5, 31.2)).toBe(390)
    expect(convertAmount(1000, 0.2134)).toBe(213)
    expect(convertAmount(1000, 0.2135)).toBe(214)
  })

  it('處理浮點誤差', () => {
    expect(convertAmount(1.005, 100)).toBe(101)
  })

  it('金額或匯率不合法時丟出錯誤', () => {
    expect(() => convertAmount(0, 1)).toThrow()
    expect(() => convertAmount(10, -1)).toThrow()
  })
})

describe('splitEvenly', () => {
  it('整除時平均分', () => {
    expect(splitEvenly(90, ['A', 'B', 'C'], 'A')).toEqual({ A: 30, B: 30, C: 30 })
  })

  it('餘數優先給付款人', () => {
    expect(splitEvenly(100, ['A', 'B', 'C'], 'B')).toEqual({ A: 33, B: 34, C: 33 })
  })

  it('付款人沒分攤時，餘數依加入順序分配', () => {
    expect(splitEvenly(100, ['B', 'C', 'D'], 'A')).toEqual({ B: 34, C: 33, D: 33 })
    expect(splitEvenly(101, ['B', 'C', 'D'], 'A')).toEqual({ B: 34, C: 34, D: 33 })
  })

  it('付款人有分攤且餘數大於 1 時，付款人先拿，再依順序', () => {
    expect(splitEvenly(102, ['A', 'B', 'C', 'D'], 'C')).toEqual({ A: 26, B: 25, C: 26, D: 25 })
  })

  it('分攤總和等於原金額', () => {
    for (const total of [1, 7, 99, 1001, 123457]) {
      const shares = splitEvenly(total, ['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'D')
      expect(Object.values(shares).reduce((s, v) => s + v, 0)).toBe(total)
    }
  })

  it('不合法的輸入丟出錯誤', () => {
    expect(() => splitEvenly(10.5, ['A'], 'A')).toThrow()
    expect(() => splitEvenly(0, ['A'], 'A')).toThrow()
    expect(() => splitEvenly(10, [], 'A')).toThrow()
  })
})

describe('computeBalances', () => {
  it('A 代墊 100，B、C 各分攤 50', () => {
    const balances = computeBalances(['A', 'B', 'C'], [expense('A', 100, ['B', 'C'])], [])
    expect(balances).toEqual({ A: 100, B: -50, C: -50 })
  })

  it('還款會抵銷淨額', () => {
    const balances = computeBalances(
      ['A', 'B', 'C'],
      [expense('A', 100, ['B', 'C'])],
      [{ fromId: 'B', toId: 'A', amount: 50 }],
    )
    expect(balances).toEqual({ A: 50, B: 0, C: -50 })
  })

  it('淨額總和永遠是 0', () => {
    const balances = computeBalances(
      ['A', 'B', 'C', 'D'],
      [
        expense('A', 1000, ['A', 'B', 'C', 'D']),
        expense('B', 333, ['A', 'B', 'C']),
        expense('D', 77, ['C']),
      ],
      [{ fromId: 'C', toId: 'A', amount: 100 }],
    )
    expect(Object.values(balances).reduce((s, v) => s + v, 0)).toBe(0)
  })

  it('分攤總和不等於帳款金額時丟出錯誤', () => {
    expect(() =>
      computeBalances(
        ['A', 'B'],
        [{ paid: { A: 100 }, amount: 100, splits: { A: 50, B: 40 } }],
        [],
      ),
    ).toThrow()
  })

  it('不在群組的成員丟出錯誤', () => {
    expect(() => computeBalances(['A'], [expense('A', 100, ['A', 'Z'])], [])).toThrow()
  })
})

describe('settle', () => {
  it('SPEC 6.7 範例：A1 給 B 20，A2 給 A1 10', () => {
    const members = ['A1', 'A2', 'B']
    const balances = computeBalances(
      members,
      [
        { paid: { B: 10 }, amount: 10, splits: { A1: 10 } },
        { paid: { B: 10 }, amount: 10, splits: { A2: 10 } },
      ],
      [],
    )
    const result = settle(members, balances, [{ id: 'A', memberIds: ['A1', 'A2'], headId: 'A1' }])
    expect(result.external).toEqual([{ fromId: 'A1', toId: 'B', amount: 20 }])
    expect(result.internal).toEqual([{ fromId: 'A2', toId: 'A1', amount: 10 }])
  })

  it('沒開家庭模式時，各自轉帳', () => {
    const result = settle(['A1', 'A2', 'B'], { A1: -10, A2: -10, B: 20 })
    expect(result.external).toEqual([
      { fromId: 'A1', toId: 'B', amount: 10 },
      { fromId: 'A2', toId: 'B', amount: 10 },
    ])
    expect(result.internal).toEqual([])
  })

  it('家庭成員待收時，由戶長付給他', () => {
    const result = settle(['H', 'K', 'B'], { H: -30, K: 10, B: 20 }, [
      { id: 'F', memberIds: ['H', 'K'], headId: 'H' },
    ])
    expect(result.external).toEqual([{ fromId: 'H', toId: 'B', amount: 20 }])
    expect(result.internal).toEqual([{ fromId: 'H', toId: 'K', amount: 10 }])
  })

  it('家庭合併後剛好歸零，對外不用轉帳', () => {
    const result = settle(['H', 'K', 'B'], { H: 10, K: -10, B: 0 }, [
      { id: 'F', memberIds: ['H', 'K'], headId: 'H' },
    ])
    expect(result.external).toEqual([])
    expect(result.internal).toEqual([{ fromId: 'K', toId: 'H', amount: 10 }])
  })

  it('戶長不在群組時，由家庭在群組中最早加入的成員代表', () => {
    const result = settle(['B', 'K1', 'K2'], { B: 30, K1: -10, K2: -20 }, [
      { id: 'F', memberIds: ['H', 'K1', 'K2'], headId: 'H' },
    ])
    expect(result.external).toEqual([{ fromId: 'K1', toId: 'B', amount: 30 }])
    expect(result.internal).toEqual([{ fromId: 'K2', toId: 'K1', amount: 20 }])
  })

  it('家庭只有一位成員在群組時，等同一般成員', () => {
    const result = settle(['H', 'B'], { H: -10, B: 10 }, [
      { id: 'F', memberIds: ['H', 'K'], headId: 'H' },
    ])
    expect(result.external).toEqual([{ fromId: 'H', toId: 'B', amount: 10 }])
    expect(result.internal).toEqual([])
  })

  it('轉帳筆數不超過單位數減一，且套用後全部歸零', () => {
    const members = ['A', 'B', 'C', 'D', 'E', 'F']
    const balances = computeBalances(
      members,
      [
        expense('A', 3000, members),
        expense('B', 1234, ['A', 'B', 'C']),
        expense('C', 999, ['D', 'E', 'F']),
        expense('F', 501, ['A', 'F']),
      ],
      [],
    )
    const families = [{ id: 'X', memberIds: ['D', 'E'], headId: 'E' }]
    const result = settle(members, balances, families)

    expect(result.external.length).toBeLessThanOrEqual(5 - 1)
    const after = applyTransfers(balances, [...result.external, ...result.internal])
    expect(isSettled(after)).toBe(true)
    for (const t of [...result.external, ...result.internal]) {
      expect(Number.isInteger(t.amount)).toBe(true)
      expect(t.amount).toBeGreaterThan(0)
    }
  })

  it('欠最多的先配應收最多的', () => {
    const result = settle(['A', 'B', 'C', 'D'], { A: 70, B: 30, C: -60, D: -40 })
    expect(result.external).toEqual([
      { fromId: 'C', toId: 'A', amount: 60 },
      { fromId: 'D', toId: 'B', amount: 30 },
      { fromId: 'D', toId: 'A', amount: 10 },
    ])
  })

  it('全部結清時沒有任何轉帳', () => {
    expect(settle(['A', 'B'], { A: 0, B: 0 })).toEqual({ external: [], internal: [] })
  })

  it('淨額總和不是 0 時丟出錯誤', () => {
    expect(() => settle(['A', 'B'], { A: 10, B: -5 })).toThrow()
  })

  it('同一人在兩個家庭時丟出錯誤', () => {
    expect(() =>
      settle(['A', 'B'], { A: 0, B: 0 }, [
        { id: 'F1', memberIds: ['A'], headId: 'A' },
        { id: 'F2', memberIds: ['A', 'B'], headId: 'B' },
      ]),
    ).toThrow()
  })
})
