import { netSplits } from './refunds'
import { computeBalances, settle, type Family, type Settlement } from './settlement'

/** 把群組的帳款、還款整理成畫面需要的數字（SPEC 5.5、6） */

export interface LedgerExpense {
  id: string
  payerPersonId: string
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
    include(e.payerPersonId)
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
  // 退款：帳款金額和份額都扣掉退的部分；收到退款的人手上多了錢，
  // 等同代墊的人把這筆錢轉給收到退款的人
  const netExpenses = expenses.map((e) => {
    const refunded = (e.refunds ?? []).reduce((sum, r) => sum + r.amount, 0)
    return {
      payerId: e.payerPersonId,
      amount: e.amount - refunded,
      splits: refunded > 0 ? netSplits(refunded, e.amount, e.splits) : e.splits,
    }
  })
  const refundTransfers = expenses.flatMap((e) =>
    (e.refunds ?? [])
      .filter((r) => r.receivedByPersonId !== e.payerPersonId)
      .map((r) => ({ fromId: e.payerPersonId, toId: r.receivedByPersonId, amount: r.amount })),
  )

  let total = 0
  for (const e of expenses) {
    paid[e.payerPersonId] += e.amount
    for (const r of e.refunds ?? []) paid[r.receivedByPersonId] -= r.amount
  }
  for (const e of netExpenses) {
    total += e.amount
    for (const [id, s] of Object.entries(e.splits)) share[id] += s
  }

  const balances = computeBalances(ids, netExpenses, [
    ...repayments.map((r) => ({ fromId: r.fromPersonId, toId: r.toPersonId, amount: r.amount })),
    ...refundTransfers,
  ])

  return { total, paid, share, balances, settlement: settle(ids, balances, families) }
}
