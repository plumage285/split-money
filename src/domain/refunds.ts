/**
 * 退款扣回每個人份額的算法（SPEC 5.6.1）。
 * 和伺服器的 public._refund_shares 相同：依分攤比例先取整數，
 * 剩下的 1 元依餘數大到小、再依 person_id 分給前面的人。
 */
export function allocateRefund(
  refunded: number,
  amount: number,
  splits: Record<string, number>,
): Record<string, number> {
  const result: Record<string, number> = {}
  if (refunded <= 0 || amount <= 0) return result
  const parts = Object.entries(splits)
    .filter(([, share]) => share > 0)
    .map(([id, share]) => ({
      id,
      base: Math.floor((refunded * share) / amount),
      rem: (refunded * share) % amount,
    }))
  let leftover = refunded - parts.reduce((sum, p) => sum + p.base, 0)
  parts.sort((a, b) => b.rem - a.rem || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const p of parts) {
    result[p.id] = p.base + (leftover > 0 ? 1 : 0)
    if (leftover > 0) leftover--
  }
  return result
}

/** 扣掉退款後每個人的份額 */
export function netSplits(
  refunded: number,
  amount: number,
  splits: Record<string, number>,
): Record<string, number> {
  const back = allocateRefund(refunded, amount, splits)
  const result: Record<string, number> = {}
  for (const [id, share] of Object.entries(splits)) result[id] = share - (back[id] ?? 0)
  return result
}
