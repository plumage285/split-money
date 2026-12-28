import { paidBy, type PayerAmount } from './payers'
import { netSplits } from './refunds'
import { computeBalances, settle, type Family, type Settlement } from './settlement'

/** 把群組的帳款、還款整理成畫面需要的數字（SPEC 5.5、6） */

export interface LedgerExpense {
  id: string
  payerPersonId: string
  /** 多人付款時每個付款人付多少（SPEC 5.6.2） */
  payers?: PayerAmount[] | null
  amount: number
  splits: Record<string, number>
  /** 這筆帳款的退款：誰收到、多少（SPEC 5.6.1） */
  refunds?: LedgerRefund[]
}

export interface LedgerRefund {
  receivedByPersonId: string
  amount: number
}

export interface LedgerRepayment {
  fromPersonId: string
  toPersonId: string
  amount: number
}

export interface Ledger {
  /** 群組總花費（已扣掉退款） */
  total: number
  /** 每個人付了多少（收到的退款會扣掉） */
  paid: Record<string, number>
  /** 每個人的花費（該分攤的份額，已扣掉退款） */
  share: Record<string, number>
  /** 每個人的淨額：正數待收、負數待付 */
  balances: Record<string, number>
  settlement: Settlement
}

/**
 * memberIds 依加入群組的順序排列；帳款中出現、但不在成員名單中的人
 * （例如資料還在同步中）也會一起計算，避免整個畫面出錯。
 */
export function buildLedger(
  memberIds: string[],
  expenses: LedgerExpense[],
  repayments: LedgerRepayment[],
  families: Family[] = [],
): Ledger {
  const ids = [...memberIds]
  const include = (id: string) => {
    if (!ids.includes(id)) ids.push(id)
  }
  for (const e of expenses) {
    Object.keys(paidBy(e)).forEach(include)
    Object.keys(e.splits).forEach(include)
    e.refunds?.forEach((r) => include(r.receivedByPersonId))
  }
  for (const r of repayments) {
    include(r.fromPersonId)
    include(r.toPersonId)
  }

  const paid: Record<string, number> = {}
  const share: Record<string, number> = {}
  for (const id of ids) {
    paid[id] = 0
    share[id] = 0
  }
  // 退款：份額扣掉退的部分（扣回的份額依原本的分攤比例）；收到退款的人手上多了錢，
  // 等同多分攤了退款金額，所以結算時把退款算進收到的人的份額
  const netShares = expenses.map((e) => {
    const refunded = (e.refunds ?? []).reduce((sum, r) => sum + r.amount, 0)
    return refunded > 0 ? netSplits(refunded, e.amount, e.splits) : e.splits
  })
  const balanceExpenses = expenses.map((e, i) => {
    const splits = { ...netShares[i] }
    for (const r of e.refunds ?? [])
      splits[r.receivedByPersonId] = (splits[r.receivedByPersonId] ?? 0) + r.amount
    return { paid: paidBy(e), amount: e.amount, splits }
  })

  let total = 0
  for (const e of expenses) {
    for (const [id, amount] of Object.entries(paidBy(e))) paid[id] += amount
    for (const r of e.refunds ?? []) paid[r.receivedByPersonId] -= r.amount
    total += e.amount - (e.refunds ?? []).reduce((sum, r) => sum + r.amount, 0)
  }
  for (const splits of netShares) {
    for (const [id, s] of Object.entries(splits)) share[id] += s
  }

  const balances = computeBalances(
    ids,
    balanceExpenses,
    repayments.map((r) => ({ fromId: r.fromPersonId, toId: r.toPersonId, amount: r.amount })),
  )

  return { total, paid, share, balances, settlement: settle(ids, balances, families) }
}
