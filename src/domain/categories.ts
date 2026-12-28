import { netSplits } from './refunds'

/** 統計和分類詳細需要的帳款欄位 */
export interface CategoryExpense {
  id: string
  title: string
  category: string
  occurredAt: string
  createdAt: string
  /** 結算幣別金額 */
  amount: number
  amountOriginal: number
  currency: string
  splits: Record<string, number>
  /** 已退的總額（結算幣別） */
  refunded: number
  refunds: { amountOriginal: number }[]
}

/** 扣掉退款後每個人還要分攤的金額（SPEC 5.6.1） */
export function remainingShares(e: CategoryExpense) {
  return e.refunded > 0 ? netSplits(e.refunded, e.amount, e.splits) : e.splits
}

/** 這筆帳款在統計裡算多少：整個群組是扣掉退款後的金額，只看我的是我的份額 */
export function expenseValue(e: CategoryExpense, me: string | undefined, mineOnly: boolean) {
  if (!mineOnly) return e.amount - e.refunded
  return me ? (remainingShares(e)[me] ?? 0) : 0
}

/** 整數百分比，加總剛好 100（最大餘數法） */
export function percentages(values: number[]) {
  const total = values.reduce((a, b) => a + b, 0)
  if (total === 0) return values.map(() => 0)
  const raw = values.map((v) => (v / total) * 100)
  const result = raw.map(Math.floor)
  let left = 100 - result.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0])
  for (const [, i] of order) {
    if (left-- <= 0) break
    result[i] += 1
  }
  return result
}

export interface CategoryTotal {
  key: string
  value: number
  pct: number
}

/**
 * 各分類的金額和百分比，依金額由大到小；沒有花費的分類不列出。
 * order 是分類的固定順序，金額一樣時照這個順序排。
 */
export function categoryTotals(
  expenses: CategoryExpense[],
  me: string | undefined,
  mineOnly: boolean,
  order: string[],
) {
  const totals = new Map<string, number>()
  for (const e of expenses) {
    const value = expenseValue(e, me, mineOnly)
    if (value > 0) totals.set(e.category, (totals.get(e.category) ?? 0) + value)
  }
  const keys = [...order, ...[...totals.keys()].filter((k) => !order.includes(k))]
  const rows = keys
    .map((key) => ({ key, value: totals.get(key) ?? 0 }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
  const pcts = percentages(rows.map((r) => r.value))
  const result: CategoryTotal[] = rows.map((r, i) => ({ ...r, pct: pcts[i] }))
  return { rows: result, total: result.reduce((a, r) => a + r.value, 0) }
}

export type CategorySort = 'amount_desc' | 'amount_asc' | 'date_desc' | 'date_asc'

export const CATEGORY_SORTS: { key: CategorySort; label: string }[] = [
  { key: 'amount_desc', label: '金額：大到小' },
  { key: 'amount_asc', label: '金額：小到大' },
  { key: 'date_desc', label: '日期：新到舊' },
  { key: 'date_asc', label: '日期：舊到新' },
]

export interface CategoryItem<E extends CategoryExpense = CategoryExpense> {
  expense: E
  /** 依目前模式的金額（整個群組是扣掉退款後的金額，只看我的是我的份額） */
  value: number
  /** 扣掉退款後的整筆金額 */
  groupValue: number
  /** 扣掉退款後的原幣金額；結算幣別的帳款是 null */
  originalValue: number | null
}

const byTime = (a: CategoryExpense, b: CategoryExpense) =>
  Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
  Date.parse(a.createdAt) - Date.parse(b.createdAt)

export function sortCategoryItems<E extends CategoryExpense>(
  items: CategoryItem<E>[],
  sort: CategorySort,
) {
  const sorted = [...items]
  // 金額一樣時，新的排前面
  const newestFirst = (a: CategoryItem<E>, b: CategoryItem<E>) => byTime(b.expense, a.expense)
  if (sort === 'amount_desc') sorted.sort((a, b) => b.value - a.value || newestFirst(a, b))
  else if (sort === 'amount_asc') sorted.sort((a, b) => a.value - b.value || newestFirst(a, b))
  else if (sort === 'date_desc') sorted.sort(newestFirst)
  else sorted.sort((a, b) => byTime(a.expense, b.expense))
  return sorted
}

/** 分類詳細（SPEC 5.5.4）：這個分類的帳款、金額、比例，和每個人在這個分類分攤多少 */
export function categoryDetail<E extends CategoryExpense>(
  expenses: E[],
  category: string,
  me: string | undefined,
  mineOnly: boolean,
  personOrder: string[],
  categoryOrder: string[],
  settlementCurrency: string,
) {
  const { rows, total: grandTotal } = categoryTotals(expenses, me, mineOnly, categoryOrder)
  const row = rows.find((r) => r.key === category)

  const items: CategoryItem<E>[] = []
  const perPersonMap = new Map<string, number>()
  for (const e of expenses) {
    if (e.category !== category) continue
    const groupValue = e.amount - e.refunded
    if (groupValue > 0) {
      for (const [id, share] of Object.entries(remainingShares(e))) {
        if (share > 0) perPersonMap.set(id, (perPersonMap.get(id) ?? 0) + share)
      }
    }
    const value = expenseValue(e, me, mineOnly)
    if (value <= 0) continue
    const foreign = e.currency !== settlementCurrency
    const refundedOriginal = e.refunds.reduce((a, r) => a + r.amountOriginal, 0)
    items.push({
      expense: e,
      value,
      groupValue,
      originalValue: foreign ? e.amountOriginal - refundedOriginal : null,
    })
  }

  const rank = (id: string) => {
    const i = personOrder.indexOf(id)
    return i === -1 ? personOrder.length : i
  }
  const perPerson = [...perPersonMap.entries()]
    .map(([id, value]) => ({ id, value }))
    .sort((a, b) => b.value - a.value || rank(a.id) - rank(b.id))

  return {
    total: row?.value ?? 0,
    pct: row?.pct ?? 0,
    grandTotal,
    totals: rows,
    items,
    perPerson,
  }
}
