import type { IconName } from '../components/Icon'

/** 帳款分類（SPEC 5.6）；color 是統計圖用的顏色 */
export const CATEGORIES: { key: string; icon: IconName; label: string; color: string }[] = [
  { key: 'food', icon: 'food', label: '餐飲', color: '#D46A3C' },
  { key: 'transport', icon: 'train', label: '交通', color: '#4F86C0' },
  { key: 'lodging', icon: 'bed', label: '住宿', color: '#C9962A' },
  { key: 'shopping', icon: 'bag', label: '購物', color: '#8A73C4' },
  { key: 'entertainment', icon: 'ticket', label: '娛樂', color: '#4E9A68' },
  { key: 'other', icon: 'dots', label: '其他', color: '#7A7F85' },
]

export function categoryOf(key: string) {
  return CATEGORIES.find((c) => c.key === key) ?? CATEGORIES[CATEGORIES.length - 1]
}
