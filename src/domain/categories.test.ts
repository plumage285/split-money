import { describe, expect, it } from 'vitest'
import {
  categoryDetail,
  categoryTotals,
  percentages,
  sortCategoryItems,
  type CategoryExpense,
} from './categories'

const ORDER = ['food', 'transport', 'lodging', 'shopping', 'entertainment', 'other']
const PEOPLE = ['a', 'b', 'c']

function expense(
  id: string,
  category: string,
  amount: number,
  splits: Record<string, number>,
  day: number,
  opts: Partial<CategoryExpense> = {},
): CategoryExpense {
  return {
    id,
    title: id,
    category,
    occurredAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`,
    createdAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`,
    amount,
    amountOriginal: amount,
    currency: 'TWD',
    splits,
    refunded: 0,
    refunds: [],
    ...opts,
  }
}

const expenses = [
  expense('train', 'transport', 300, { a: 100, b: 100, c: 100 }, 24),
  expense('taxi', 'transport', 90, { b: 45, c: 45 }, 26),
  expense('bus', 'transport', 300, { a: 150, b: 150 }, 25, {
    currency: 'JPY',
    amountOriginal: 1500,
  }),
  expense('ramen', 'food', 310, { a: 104, b: 103, c: 103 }, 25),
]

describe('categoryTotals', () => {
  it('依金額由大到小，百分比加起來是 100', () => {
    const { rows, total } = categoryTotals(expenses, 'a', false, ORDER)
    expect(rows.map((r) => r.key)).toEqual(['transport', 'food'])
    expect(total).toBe(1000)
    expect(rows.reduce((a, r) => a + r.pct, 0)).toBe(100)
  })

  it('只看我的用我的份額', () => {
    const { rows } = categoryTotals(expenses, 'a', true, ORDER)
    expect(rows).toEqual([
      { key: 'transport', value: 250, pct: 71 },
      { key: 'food', value: 104, pct: 29 },
    ])
  })

  it('百分比用最大餘數法', () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33])
    expect(percentages([0, 0])).toEqual([0, 0])
  })
})

describe('categoryDetail', () => {
  it('整個群組：金額、比例、筆數和每人花多少', () => {
    const d = categoryDetail(expenses, 'transport', 'a', false, PEOPLE, ORDER, 'TWD')
    expect(d.total).toBe(690)
    expect(d.pct).toBe(69)
    expect(d.items.map((i) => i.expense.id).sort()).toEqual(['bus', 'taxi', 'train'])
    // b 最多；a、c 以外依加入順序
    expect(d.perPerson).toEqual([
      { id: 'b', value: 295 },
      { id: 'a', value: 250 },
      { id: 'c', value: 145 },
    ])
    expect(d.items.find((i) => i.expense.id === 'bus')!.originalValue).toBe(1500)
    expect(d.items.find((i) => i.expense.id === 'train')!.originalValue).toBeNull()
  })

  it('只看我的：只列出我有分攤的帳款，金額是我的份額', () => {
    const d = categoryDetail(expenses, 'transport', 'a', true, PEOPLE, ORDER, 'TWD')
    expect(d.total).toBe(250)
    expect(d.items.map((i) => [i.expense.id, i.value, i.groupValue])).toEqual([
      ['train', 100, 300],
      ['bus', 150, 300],
    ])
  })

  it('退款後的金額；全額退款的帳款不列出', () => {
    const list = [
      expense('half', 'transport', 400, { a: 200, b: 200 }, 24, {
        refunded: 100,
        currency: 'JPY',
        amountOriginal: 2000,
        refunds: [{ amountOriginal: 500 }],
      }),
      expense('gone', 'transport', 200, { a: 100, b: 100 }, 25, {
        refunded: 200,
        refunds: [{ amountOriginal: 200 }],
      }),
    ]
    const d = categoryDetail(list, 'transport', 'a', false, PEOPLE, ORDER, 'TWD')
    expect(d.items.map((i) => [i.expense.id, i.value, i.originalValue])).toEqual([
      ['half', 300, 1500],
    ])
    expect(d.perPerson).toEqual([
      { id: 'a', value: 150 },
      { id: 'b', value: 150 },
    ])
  })

  it('沒有帳款的分類是空的', () => {
    const d = categoryDetail(expenses, 'lodging', 'a', false, PEOPLE, ORDER, 'TWD')
    expect(d.items).toEqual([])
    expect(d.total).toBe(0)
  })
})

describe('sortCategoryItems', () => {
  const items = categoryDetail(expenses, 'transport', 'a', false, PEOPLE, ORDER, 'TWD').items
  const ids = (sort: Parameters<typeof sortCategoryItems>[1]) =>
    sortCategoryItems(items, sort).map((i) => i.expense.id)

  it('金額一樣時，新的排前面', () => {
    expect(ids('amount_desc')).toEqual(['bus', 'train', 'taxi'])
    expect(ids('amount_asc')).toEqual(['taxi', 'bus', 'train'])
  })

  it('依日期排', () => {
    expect(ids('date_desc')).toEqual(['taxi', 'bus', 'train'])
    expect(ids('date_asc')).toEqual(['train', 'bus', 'taxi'])
  })
})
