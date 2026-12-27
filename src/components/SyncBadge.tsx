import { useFailedOutbox, usePendingCount, useSyncStatus } from '../data/hooks'

/** 同步狀態（SPEC 8.3）：已同步 / 待同步 N 筆 / 離線中 / 同步失敗 */
export default function SyncBadge() {
  const status = useSyncStatus()
  const pending = usePendingCount() ?? 0
  const failed = useFailedOutbox()?.length ?? 0

  if (failed > 0) return <span className="sync-badge error">{failed} 筆同步失敗</span>
  if (!status.online) {
    return (
      <span className="sync-badge offline">
        離線中{pending > 0 ? `・待同步 ${pending} 筆` : ''}
      </span>
    )
  }
  // 背景同步很頻繁，只在有資料等待上傳時才顯示
  if (pending > 0) return <span className="sync-badge">待同步 {pending} 筆</span>
  return null
}
