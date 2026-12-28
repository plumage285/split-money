import { describe, expect, it } from 'vitest'
import { allocatePayers, mainPayer, paidBy, payerIds } from './payers'

describe('多人付款', () => {
  it('單人付款整筆算在付款人', () => {
    expect(paidBy({ payerPersonId: 'a', amount: 900 })).toEqual({ a: 900 })
    expect(paidBy({ payerPersonId: 'a', amount: 900, payers: [] })).toEqual({ a: 900 })
  })

  it('多人付款依每個人付的金額', () => {
    const e = {
      payerPersonId: 'a',
      amount: 900,
      payers: [
        { personId: 'b', amountOriginal: 300, amount: 300 },
        { personId: 'a', amountOriginal: 600, amount: 600 },
      ],
    }
    expect(paidBy(e)).toEqual({ a: 600, b: 300 })
    expect(payerIds(e)).toEqual(['a', 'b'])
  })

  it('換算的零頭依小數大到小分配，加總等於帳款金額', () => {
    // ¥52,000 × 0.2040187 = NT$10,609；三人付 30,000 / 15,000 / 7,000
    const result = allocatePayers(
      10609,
      [
        { personId: 'a', amountOriginal: 30000 },
        { personId: 'b', amountOriginal: 15000 },
        { personId: 'c', amountOriginal: 7000 },
      ],
      ['a', 'b', 'c'],
    )
    expect(result.map((p) => p.amount)).toEqual([6121, 3060, 1428])
    expect(result.reduce((s, p) => s + p.amount, 0)).toBe(10609)
  })

  it('小數一樣大時依加入群組的順序', () => {
    const result = allocatePayers(
      100,
      [
        { personId: 'b', amountOriginal: 1 },
        { personId: 'a', amountOriginal: 1 },
        { personId: 'c', amountOriginal: 1 },
      ],
      ['a', 'b', 'c'],
    )
    expect(Object.fromEntries(result.map((p) => [p.personId, p.amount]))).toEqual({
      a: 34,
      b: 33,
      c: 33,
    })
  })

  it('付最多的人是主要付款人，一樣多時依順序', () => {
    expect(
      mainPayer(
        [
          { personId: 'b', amount: 500 },
          { personId: 'a', amount: 500 },
          { personId: 'c', amount: 100 },
        ],
        ['a', 'b', 'c'],
      ),
    ).toBe('a')
  })
})
