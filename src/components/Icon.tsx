import { ART_ICONS } from './artIcons'
import { UI_ICONS, UI_ICONS_FILL } from './uiIcons'

type UiName = keyof typeof UI_ICONS
type ArtName = keyof typeof ART_ICONS

/** 介面圖示用 UI_ICONS；分類和群組圖案用 ART_ICONS */
export type IconName = UiName | ArtName

/** Phosphor Icons 的圖示（取代 emoji，跟設計稿一致）。fill：目前所在分頁用的實心版 */
export default function Icon({
  name,
  size = 22,
  fill = false,
  className,
  style,
}: {
  name: IconName
  size?: number
  fill?: boolean
  className?: string
  style?: React.CSSProperties
}) {
  if (name in ART_ICONS) {
    return <ArtSvg name={name as ArtName} size={size} className={className} style={style} />
  }
  const ui = name as UiName
  const d =
    fill && ui in UI_ICONS_FILL ? UI_ICONS_FILL[ui as keyof typeof UI_ICONS_FILL] : UI_ICONS[ui]
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

/** 色塊右上角淡淡的群組圖案 */
export function GroupPatternMark({ icon, size = 110 }: { icon: IconName | null; size?: number }) {
  if (!icon) return null
  if (icon in ART_ICONS)
    return <ArtSvg name={icon as ArtName} size={size} className="pattern-mark" />
  return <Icon name={icon} size={size} className="pattern-mark" />
}

/** 開源圖示庫的圖示，用填色繪製 */
function ArtSvg({
  name,
  size,
  className,
  style,
}: {
  name: ArtName
  size: number
  className?: string
  style?: React.CSSProperties
}) {
  const art = ART_ICONS[name]
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox={`0 0 ${art.size} ${art.size}`}
      fill="currentColor"
      aria-hidden="true"
    >
      {art.paths.map((p, i) => (
        <path key={i} d={p.d} fillRule={'evenodd' in p ? 'evenodd' : undefined} />
      ))}
    </svg>
  )
}
