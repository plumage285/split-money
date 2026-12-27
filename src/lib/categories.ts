/** 帳款分類（SPEC 5.6） */
export const CATEGORIES = [
  { key: 'food', icon: '🍽️', label: '餐飲' },
  { key: 'transport', icon: '🚗', label: '交通' },
  { key: 'lodging', icon: '🏨', label: '住宿' },
  { key: 'entertainment', icon: '🎟️', label: '門票娛樂' },
  { key: 'shopping', icon: '🛍️', label: '購物' },
  { key: 'other', icon: '📦', label: '其他' },
] as const

export function categoryOf(key: string) {
  return CATEGORIES.find((c) => c.key === key) ?? CATEGORIES[CATEGORIES.length - 1]
}
