import { describe, expect, it } from 'vitest'
import {
  cleanItems,
  customRemaining,
  itemsDiff,
  sharesFromOriginal,
  splitByItems,
  type ExpenseItem,
} from './itemSplit'

const A = 'a'
const B = 'b'
const C = 'c'
const D = 'd'
const members = [A, B, C, D]
const item = (amount: number, people: string[] | null = null, name = 'x'): ExpenseItem => ({
  name,
  translation: null,
  amount,
  people,
})

// SPEC 5.6.3 的範例：超市 7 個品項，實付 ¥4,925
const receipt = [
  item(258),
  item(198),
  item(298),
  item(880, [A]),
  item(1280, [D]),
  item(1320, [B, C]),
  item(326),
]

describe('splitByItems', () => {
  it('個人品項只算給那個人，大家分的平均分，差額依比例', () => {
    const r = splitByItems(receipt, 4925, members, 'proportional', members)
    if (!r.ok) throw new Error(r.reason)
    expect(r.people[A].own).toBe(880)
    expect(r.people[A].shared).toBe(270)
    expect(r.people[B].own).toBe(660)
    expect(r.people[A].diff).toBeCloseTo(92.05, 2)
    const sum = Object.values(r.people).reduce((s, p) => s + p.total, 0)
    expect(sum).toBeCloseTo(4925, 6)
  })

  it('換算成台幣後加總剛好等於帳款金額', () => {
    const r = splitByItems(receipt, 4925, members, 'proportional', members)
    if (!r.ok) throw new Error(r.reason)
    const originals = Object.fromEntries(Object.entries(r.people).map(([id, p]) => [id, p.total]))
    const shares = sharesFromOriginal(1005, originals, members)
    expect(shares).toEqual({ [A]: 253, [B]: 205, [C]: 205, [D]: 342 })
  })

  it('只列個人物品時，沒列到的差額由大家分', () => {
    const r = splitByItems([item(880, [A])], 3000, members, 'shared', members)
    if (!r.ok) throw new Error(r.reason)
    expect(r.people[A].total).toBe(1410)
    expect(r.people[B].total).toBe(530)
    expect(r.people[B].diff).toBe(530)
  })

  it('沒勾大家分的人只算自己的品項', () => {
    const r = splitByItems([item(100), item(50, [D])], 150, [A, B], 'proportional', members)
    if (!r.ok) throw new Error(r.reason)
    expect(r.people).toEqual({
      [A]: { own: 0, shared: 50, diff: 0, total: 50 },
      [B]: { own: 0, shared: 50, diff: 0, total: 50 },
      [D]: { own: 50, shared: 0, diff: 0, total: 50 },
    })
  })

  it('差額是負的（打折）一律依比例，不會有人變成負數', () => {
    const r = splitByItems([item(900, [A]), item(100, [B])], 800, members, 'shared', members)
    if (!r.ok) throw new Error(r.reason)
    expect(r.people[A].total).toBeCloseTo(720, 6)
    expect(r.people[B].total).toBeCloseTo(80, 6)
    expect(r.people[C]).toBeUndefined()
  })

  it('有大家分的品項卻沒有人勾選時不能存', () => {
    expect(splitByItems([item(100)], 100, [], 'proportional', members)).toEqual({
      ok: false,
      reason: 'no_shared',
    })
  })

  it('沒有品項或金額不是正數時不能存', () => {
    expect(splitByItems([], 100, members, 'shared', members).ok).toBe(false)
    expect(splitByItems([item(0)], 100, members, 'shared', members).ok).toBe(false)
  })

  it('已經不在群組的人略過，他的品項改成大家分', () => {
    const r = splitByItems([item(100, ['gone'])], 100, [A, B], 'shared', members)
    if (!r.ok) throw new Error(r.reason)
    expect(r.people[A].shared).toBe(50)
  })
})

describe('itemsDiff / customRemaining', () => {
  it('避免浮點誤差', () => {
    expect(itemsDiff([item(0.1), item(0.2)], 0.3)).toBe(0)
    expect(customRemaining({ [A]: 1500, [B]: 1500, [C]: 1000 }, 4925)).toBe(925)
    expect(customRemaining({ [A]: 3000 }, 2000)).toBe(-1000)
  })
})

describe('cleanItems', () => {
  it('去掉空白、限制長度和數量，沒指定人的是大家分', () => {
    const many = Array.from({ length: 45 }, () => item(1, []))
    const cleaned = cleanItems(many)
    expect(cleaned).toHaveLength(40)
    expect(cleaned[0].people).toBeNull()
    expect(cleanItems([{ name: '  ', translation: ' ', amount: 1.005, people: [A, A] }])).toEqual([
      { name: '品項', translation: null, amount: 1, people: [A] },
    ])
  })
})
