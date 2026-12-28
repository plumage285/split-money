import { paidBy, payerIds, type PayerAmount } from './payers'
import { allocateRefund } from './refunds'

/**
 * 報表（SPEC 5.5.2）：一筆紀錄一列，每個人一欄。
 * 退款寫成負的金額、付款人是收到退款的人；還款寫成「付款人代墊、收款人分攤」。
 * 每一格都用和結算相同的算法，所以每個人的淨額等於群組頁的待收 / 待付。
 */

export interface ReportExpenseInput {
  id: string
  title: string
  category: string
  occurredAt: string
  createdAt: string
  payerPersonId: string
  /** 多人付款時每個付款人付多少（SPEC 5.6.2） */
  payers?: PayerAmount[] | null
  amount: number
  amountOriginal: number
  currency: string
  exchangeRate: number
  splits: Record<string, number>
  refunds: ReportRefundInput[]
}

export interface ReportRefundInput {
  id: string
  receivedByPersonId: string
  amount: number
  amountOriginal: number
  occurredAt: string
  createdAt: string
}

export interface ReportRepaymentInput {
  id: string
  fromPersonId: string
  toPersonId: string
  amount: number
  occurredAt: string
  createdAt: string
}

export type ReportKind = 'expense' | 'refund' | 'repayment'

export interface ReportRow {
  kind: ReportKind
  /** 帳款、退款或還款自己的 id */
  id: string
  /** 退款所屬的帳款 */
  expenseId: string | null
  occurredAt: string
  createdAt: string
  /** 帳款和退款的名稱；還款是 null，畫面自己組「小明 給 你」 */
  title: string | null
  category: string | null
  /** 付款人；多人付款時是付最多的人 */
  payerId: string
  /** 每個人在這一列付出多少：多人付款有好幾人，退款是收到的人（負的），還款是付款人 */
  paidBy: Record<string, number>
  /** 付款人名單，付最多的在前面（畫面寫「小明、阿凱 付」） */
  payerIds: string[]
  /** 還款的收款人 */
  toId: string | null
  /** 結算幣別金額，退款是負的 */
  amount: number
  /** 外幣帳款的原幣金額，退款是負的；結算幣別的紀錄是 null */
  original: { amount: number; currency: string } | null
  exchangeRate: number | null
  /** 每個人在這筆分攤多少，沒分攤的人不在裡面 */
  shares: Record<string, number>
}

export interface ReportTotals {
  /** 代墊合計：帳款和退款付出去的錢，不含還款 */
  paid: Record<string, number>
  /** 分攤合計：不含還款 */
  owed: Record<string, number>
  /** 還款：付出去的是 +，收到的是 − */
  repaid: Record<string, number>
  /** 淨額＝代墊 − 分攤 ＋ 還款 */
  net: Record<string, number>
  /** 帳款和退款金額的加總（不含還款） */
  total: number
}

export interface Report {
  /** 每人欄位的順序：依加入群組的順序，紀錄裡出現的其他人接在後面 */
  personIds: string[]
  rows: ReportRow[]
  totals: ReportTotals
}

/** 這一列讓每個人的淨額變多少；每一列加起來是 0 */
export function rowNets(row: ReportRow, personIds: string[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const id of personIds) {
    result[id] = (row.paidBy[id] ?? 0) - (row.shares[id] ?? 0)
  }
  return result
}

export function reportTotals(rows: ReportRow[], personIds: string[]): ReportTotals {
  const paid: Record<string, number> = {}
  const owed: Record<string, number> = {}
  const repaid: Record<string, number> = {}
  const net: Record<string, number> = {}
  for (const id of personIds) {
    paid[id] = 0
    owed[id] = 0
    repaid[id] = 0
  }
  let total = 0
  for (const row of rows) {
    if (row.kind === 'repayment') {
      // 還款不是花費，另外記：付款人 +，收款人 −
      for (const [id, v] of Object.entries(row.paidBy)) repaid[id] = (repaid[id] ?? 0) + v
      for (const [id, v] of Object.entries(row.shares)) repaid[id] = (repaid[id] ?? 0) - v
      continue
    }
    total += row.amount
    for (const [id, v] of Object.entries(row.paidBy)) paid[id] = (paid[id] ?? 0) + v
    for (const [id, share] of Object.entries(row.shares)) owed[id] = (owed[id] ?? 0) + share
  }
  for (const id of personIds) net[id] = paid[id] - owed[id] + repaid[id]
  return { paid, owed, repaid, net, total }
}

/** 檢核：代墊合計等於分攤合計，所有人淨額加起來是 0；回傳差額，0 代表對得起來 */
export function reportMismatch(totals: ReportTotals) {
  const paid = Object.values(totals.paid).reduce((a, b) => a + b, 0)
  const owed = Object.values(totals.owed).reduce((a, b) => a + b, 0)
  return paid - owed
}

/** 依發生時間、再依建立時間排序；用實際時間比較，時區寫法不同也不會排錯 */
const byTime = (
  a: { occurredAt: string; createdAt: string },
  b: { occurredAt: string; createdAt: string },
) =>
  Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
  Date.parse(a.createdAt) - Date.parse(b.createdAt)

export function buildReport(
  memberIds: string[],
  expenses: ReportExpenseInput[],
  repayments: ReportRepaymentInput[],
  settlementCurrency: string,
): Report {
  const personIds = [...memberIds]
  const include = (id: string) => {
    if (!personIds.includes(id)) personIds.push(id)
  }
  const rows: ReportRow[] = []

  for (const e of expenses) {
    const foreign = e.currency !== settlementCurrency
    const shares = Object.fromEntries(Object.entries(e.splits).filter(([, s]) => s !== 0))
    rows.push({
      kind: 'expense',
      id: e.id,
      expenseId: null,
      occurredAt: e.occurredAt,
      createdAt: e.createdAt,
      title: e.title,
      category: e.category,
      payerId: payerIds(e)[0],
      paidBy: paidBy(e),
      payerIds: payerIds(e),
      toId: null,
      amount: e.amount,
      original: foreign ? { amount: e.amountOriginal, currency: e.currency } : null,
      exchangeRate: foreign ? e.exchangeRate : null,
      shares,
    })
    payerIds(e).forEach(include)
    Object.keys(shares).forEach(include)

    // 同一筆帳款有好幾次退款時，每一次扣回的份額是「累計到這次」減掉「累計到上次」，
    // 加起來就等於結算用的總扣回（SPEC 5.6.1）
    const refunds = [...e.refunds].sort(byTime)
    let before: Record<string, number> = {}
    let cumulative = 0
    for (const r of refunds) {
      cumulative += r.amount
      const after = allocateRefund(cumulative, e.amount, e.splits)
      const back: Record<string, number> = {}
      for (const id of Object.keys(after)) {
        const v = after[id] - (before[id] ?? 0)
        if (v !== 0) back[id] = -v
      }
      before = after
      rows.push({
        kind: 'refund',
        id: r.id,
        expenseId: e.id,
        occurredAt: r.occurredAt,
        createdAt: r.createdAt,
        title: e.title,
        category: e.category,
        payerId: r.receivedByPersonId,
        paidBy: { [r.receivedByPersonId]: -r.amount },
        payerIds: [r.receivedByPersonId],
        toId: null,
        amount: -r.amount,
        original: foreign ? { amount: -r.amountOriginal, currency: e.currency } : null,
        exchangeRate: foreign ? e.exchangeRate : null,
        shares: back,
      })
      include(r.receivedByPersonId)
    }
  }

  for (const r of repayments) {
    rows.push({
      kind: 'repayment',
      id: r.id,
      expenseId: null,
      occurredAt: r.occurredAt,
      createdAt: r.createdAt,
      title: null,
      category: null,
      payerId: r.fromPersonId,
      paidBy: { [r.fromPersonId]: r.amount },
      payerIds: [r.fromPersonId],
      toId: r.toPersonId,
      amount: r.amount,
      original: null,
      exchangeRate: null,
      shares: { [r.toPersonId]: r.amount },
    })
    include(r.fromPersonId)
    include(r.toPersonId)
  }

  rows.sort(byTime)
  return { personIds, rows, totals: reportTotals(rows, personIds) }
}
