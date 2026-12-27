import { computeBalances, settle, type Family, type Settlement } from './settlement'

/** 把群組的帳款、還款整理成畫面需要的數字（SPEC 5.5、6） */

export interface LedgerExpense {
  id: string
  payerPersonId: string
  amount: number
  splits: Record<string, number>
}

export interface LedgerRepayment {
  fromPersonId: string
  toPersonId: string
  amount: number
}

export interface Ledger {
  /** 群組總花費 */
  total: number
  /** 每個人付了多少 */
  paid: Record<string, number>
  /** 每個人的花費（該分攤的份額） */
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
  let total = 0
  for (const e of expenses) {
    total += e.amount
    paid[e.payerPersonId] += e.amount
    for (const [id, s] of Object.entries(e.splits)) share[id] += s
  }

  const balances = computeBalances(
    ids,
    expenses.map((e) => ({ payerId: e.payerPersonId, amount: e.amount, splits: e.splits })),
    repayments.map((r) => ({ fromId: r.fromPersonId, toId: r.toPersonId, amount: r.amount })),
  )

  return { total, paid, share, balances, settlement: settle(ids, balances, families) }
}
