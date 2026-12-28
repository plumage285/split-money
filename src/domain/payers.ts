/**
 * 多人付款（SPEC 5.6.2）。
 * 單人付款時 payers 是空的，整筆算在 payerPersonId；多人付款時每個付款人一筆。
 */

export interface PayerAmount {
  personId: string
  /** 帳款原幣金額，可以有小數 */
  amountOriginal: number
  /** 結算幣別金額（整數），所有付款人加起來等於帳款金額 */
  amount: number
}

export interface PaidExpense {
  payerPersonId: string
  amount: number
  payers?: PayerAmount[] | null
}

/** 這筆帳款每個人付了多少（結算幣別） */
export function paidBy(e: PaidExpense): Record<string, number> {
  if (e.payers && e.payers.length > 1) {
    const result: Record<string, number> = {}
    for (const p of e.payers) result[p.personId] = (result[p.personId] ?? 0) + p.amount
    return result
  }
  return { [e.payerPersonId]: e.amount }
}

/** 付款人名單，付最多的在前面 */
export function payerIds(e: PaidExpense): string[] {
  if (e.payers && e.payers.length > 1) {
    return [...e.payers].sort((a, b) => b.amount - a.amount).map((p) => p.personId)
  }
  return [e.payerPersonId]
}

/**
 * 每人付的原幣金額換算成結算幣別：依比例分配 total，先取整數，
 * 剩下的 1 元依小數大到小分給付款人，一樣大時依 order（成員加入群組的順序）。
 * 回傳的金額加起來剛好等於 total。
 */
export function allocatePayers(
  total: number,
  originals: { personId: string; amountOriginal: number }[],
  order: string[],
): PayerAmount[] {
  const sum = originals.reduce((s, p) => s + p.amountOriginal, 0)
  if (!(sum > 0)) throw new Error('付款金額必須大於 0')
  const rank = (id: string) => {
    const i = order.indexOf(id)
    return i < 0 ? order.length : i
  }
  const parts = originals.map((p, index) => {
    const exact = (total * p.amountOriginal) / sum
    // 先修正浮點誤差，避免 299.99999 被當成 299
    const fixed = Number(exact.toFixed(6))
    const base = Math.floor(fixed)
    return { ...p, index, base, rem: fixed - base }
  })
  let leftover = total - parts.reduce((s, p) => s + p.base, 0)
  const byRemainder = [...parts].sort(
    (a, b) => b.rem - a.rem || rank(a.personId) - rank(b.personId) || a.index - b.index,
  )
  for (const p of byRemainder) {
    if (leftover <= 0) break
    p.base += 1
    leftover -= 1
  }
  return parts.map((p) => ({
    personId: p.personId,
    amountOriginal: p.amountOriginal,
    amount: p.base,
  }))
}

/** 付最多的人；一樣多時依 order。分攤的餘數和退款預設都給這個人（SPEC 5.6.2） */
export function mainPayer(payers: { personId: string; amount: number }[], order: string[]): string {
  const rank = (id: string) => {
    const i = order.indexOf(id)
    return i < 0 ? order.length : i
  }
  return [...payers].sort((a, b) => b.amount - a.amount || rank(a.personId) - rank(b.personId))[0]
    .personId
}

/** 「小明、阿凱」；三人以上寫「小明等 3 人」（SPEC 5.6.2） */
export function payerNames(ids: string[], nameOf: (id: string) => string): string {
  if (ids.length <= 2) return ids.map(nameOf).join('、')
  return `${nameOf(ids[0])}等 ${ids.length} 人`
}
