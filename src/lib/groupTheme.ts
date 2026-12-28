import type { IconName } from '../components/Icon'

/** 群組顏色：base 是色塊，soft 是同色系的淺色卡片 */
export const GROUP_COLORS = [
  { key: 'orange', label: '橘', base: '#E8956B', soft: '#F7E9E1' },
  { key: 'yellow', label: '黃', base: '#EBC867', soft: '#F8F0D9' },
  { key: 'pink', label: '粉', base: '#E6A9A4', soft: '#F7E9E7' },
  { key: 'teal', label: '青', base: '#84BDB5', soft: '#E4F0EE' },
  { key: 'green', label: '綠', base: '#9DC1A0', soft: '#E8F1E8' },
  { key: 'blue', label: '藍', base: '#8FB0CF', soft: '#E6EDF5' },
  { key: 'purple', label: '紫', base: '#B4A6CF', soft: '#EEEAF4' },
  { key: 'sand', label: '沙', base: '#CDB48E', soft: '#F3EDE3' },
] as const

/** 群組背景圖案 */
export const GROUP_PATTERNS: { key: string; label: string; icon: IconName | null }[] = [
  { key: 'none', label: '無', icon: null },
  { key: 'plane', label: '飛機', icon: 'plane' },
  { key: 'car', label: '車子', icon: 'car' },
  { key: 'tent', label: '露營', icon: 'tent' },
  { key: 'cutlery', label: '餐具', icon: 'food' },
  { key: 'ticket', label: '票根', icon: 'ticket' },
]

export function groupColor(key: string | undefined) {
  return GROUP_COLORS.find((c) => c.key === key) ?? GROUP_COLORS[0]
}

export function groupPattern(key: string | undefined) {
  return GROUP_PATTERNS.find((p) => p.key === key) ?? GROUP_PATTERNS[1]
}

/** 套在群組頁根元素上的 CSS 變數 */
export function groupStyle(color: string | undefined) {
  const c = groupColor(color)
  return { '--group': c.base, '--group-soft': c.soft } as React.CSSProperties
}
