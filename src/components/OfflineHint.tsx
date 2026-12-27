/** 只能在線上做的操作，離線時顯示的提示（SPEC 8.2） */
export default function OfflineHint({
  show,
  text = '需要連上網路才能使用',
}: {
  show: boolean
  text?: string
}) {
  if (!show) return null
  return <p className="hint offline-hint">📡 {text}</p>
}
