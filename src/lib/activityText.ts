import type { ActivityRow } from '../data/db'
import { categoryOf } from './categories'
import { formatDateTime, formatMoney } from './format'

/** 把動態紀錄轉成文字（SPEC 5.8） */

type Snapshot = Record<string, unknown>

const fieldLabels: Record<string, string> = {
  title: '標題',
  category: '分類',
  amount: '金額',
  amount_original: '原幣金額',
  currency: '幣別',
  payer: '付款人',
  occurred_at: '日期',
  note: '備註',
  splits: '分攤',
  payers: '多人付款',
  from: '付款人',
  to: '收款人',
}

function describeValue(field: string, value: unknown, currency: string): string {
  if (value === null || value === undefined || value === '') return '（空白）'
  switch (field) {
    case 'amount':
      return formatMoney(Number(value), currency)
    case 'category':
      return categoryOf(String(value)).label
    case 'occurred_at':
      return formatDateTime(String(value))
    case 'splits':
      return (value as { name: string; share: number }[])
        .map((s) => `${s.name} ${formatMoney(s.share, currency)}`)
        .join('、')
    case 'payers': {
      // 單人付款時是空陣列（SPEC 5.6.2）
      const list = value as { name: string; amount: number }[]
      if (list.length === 0) return '（無）'
      return list.map((p) => `${p.name} ${formatMoney(p.amount, currency)}`).join('、')
    }
    default:
      return String(value)
  }
}

export interface ActivityText {
  summary: string
  /** 修改了哪些欄位：「金額：100 → 120」 */
  details: string[]
}

export function describeActivity(
  activity: ActivityRow,
  actor: string,
  currency: string,
): ActivityText {
  const d = activity.diff as Snapshot
  const money = (v: unknown) => formatMoney(Number(v), currency)
  const label = (field: string) =>
    activity.action.startsWith('refund_') && field === 'to'
      ? '收到退款的人'
      : (fieldLabels[field] ?? field)
  const changes = (d.changes ?? {}) as Record<string, { old: unknown; new: unknown }>
  const details = Object.entries(changes)
    // 結算幣別的帳款，原幣金額和金額相同，不重複列出
    .filter(
      ([field, c]) =>
        !(
          field === 'amount_original' &&
          Number(c.old) === Number(changes.amount?.old) &&
          Number(c.new) === Number(changes.amount?.new)
        ),
    )
    .map(
      ([field, c]) =>
        `${label(field)}：${describeValue(field, c.old, currency)} → ${describeValue(field, c.new, currency)}`,
    )

  switch (activity.action) {
    case 'group_created':
      return { summary: `${actor} 建立了群組「${d.name}」`, details: [] }
    case 'group_renamed':
      return { summary: `${actor} 把群組名稱從「${d.old}」改為「${d.new}」`, details: [] }
    case 'appearance_changed':
      return { summary: `${actor} 更換了群組的顏色與背景圖案`, details: [] }
    case 'invite_regenerated':
      return { summary: `${actor} 重新產生了邀請連結`, details: [] }
    case 'member_added':
      return {
        summary: `${actor} 新增了${d.virtual ? '虛擬成員' : '成員'}「${d.name}」`,
        details: [],
      }
    case 'member_joined':
      return { summary: `${d.name} 用邀請連結加入了群組`, details: [] }
    case 'member_claimed':
      return { summary: `${d.name} 認領了虛擬成員「${d.virtual_name}」`, details: [] }
    case 'member_left':
      return { summary: `${d.name} 退出了群組`, details: [] }
    case 'member_removed':
      return { summary: `${actor} 把 ${d.name} 移出了群組`, details: [] }
    case 'group_archived':
      return { summary: `${actor} 封存了群組`, details: [] }
    case 'group_unarchived':
      return { summary: `${actor} 解除了群組的封存`, details: [] }
    case 'family_mode_on':
      return { summary: `${actor} 開啟了「${d.family}」的家庭模式`, details: [] }
    case 'family_mode_off':
      return { summary: `${actor} 關閉了「${d.family}」的家庭模式`, details: [] }
    case 'family_head_changed':
      return { summary: `${actor} 把「${d.family}」在這個群組的戶長設為 ${d.head}`, details: [] }
    case 'expense_created':
      return { summary: `${actor} 新增了帳款「${d.title}」${money(d.amount)}`, details: [] }
    case 'expense_updated':
      return { summary: `${actor} 修改了帳款「${d.title}」`, details }
    case 'expense_deleted':
      return { summary: `${actor} 刪除了帳款「${d.title}」${money(d.amount)}`, details: [] }
    case 'repayment_created':
      return { summary: `${actor} 記錄了還款：${d.from} → ${d.to} ${money(d.amount)}`, details: [] }
    case 'repayment_updated': {
      const s = (d.summary ?? {}) as Snapshot
      return { summary: `${actor} 修改了還款：${s.from} → ${s.to}`, details }
    }
    case 'repayment_deleted':
      return { summary: `${actor} 刪除了還款：${d.from} → ${d.to} ${money(d.amount)}`, details: [] }
    case 'refund_created':
      return {
        summary: `${actor} 記錄了退款：「${d.title}」退了 ${money(d.amount)} 給 ${d.to}`,
        details: [],
      }
    case 'refund_updated': {
      const s = (d.summary ?? {}) as Snapshot
      return { summary: `${actor} 修改了「${s.title}」的退款`, details }
    }
    case 'refund_deleted':
      return {
        summary: `${actor} 刪除了退款：「${d.title}」退給 ${d.to} 的 ${money(d.amount)}`,
        details: [],
      }
    default:
      return { summary: `${actor} ${activity.action}`, details: [] }
  }
}
