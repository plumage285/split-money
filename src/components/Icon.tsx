import { ART_ICONS } from './artIcons'

/** 線條圖示（取代 emoji，跟設計稿一致） */
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  chev: 'M9 6l6 6-6 6',
  chevd: 'M6 9l6 6 6-6',
  food: 'M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1.5-3 4-3 7h3',
  train:
    'M7 3h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 10h14M9 17l-2 4M15 17l2 4',
  bed: 'M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6M7 12h.01',
  bag: 'M5 8h14l-1 12H6L5 8zM9 8a3 3 0 0 1 6 0',
  ticket: 'M4 8a2 2 0 0 0 0 4v4h16v-4a2 2 0 0 0 0-4V4H4v4zM14 4v16',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  plane:
    'M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z',
  car: 'M3 16v-3.5L5.5 8h9l4 4.5H21V16h-2M3 16h2M9 16h6M5 12.5h14M7 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10.5 8v4.5',
  tent: 'M12 5L3 20h18L12 5zM12 12.5L8.5 20M12 12.5l3.5 8M10.5 3l1.5 2 1.5-2M2 20h20',
  share: 'M12 15V3M7 8l5-5 5 5M5 13v7h14v-7',
  users:
    'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.4 3.6-8 8-8s8 3.6 8 8',
  group: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM3 10h18',
  palette:
    'M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1.2.3-2.2 1.5-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10zM7.5 11h.01M10 7h.01M14.5 7h.01',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  filter: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  check: 'M5 12l5 5 9-10',
  archive: 'M3 5h18v4H3zM5 9v10h14V9M10 13h4',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  family:
    'M7 7a2.5 2.5 0 1 0 0-.01M17 7a2.5 2.5 0 1 0 0-.01M3 20v-4a4 4 0 0 1 8 0M13 20v-4a4 4 0 0 1 8 0',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  refresh: 'M20 11a8 8 0 0 0-14.9-3M4 5v4h4M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4',
  close: 'M6 6l12 12M18 6L6 18',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3zM9 12l2 2 4-4',
  sort: 'M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  alert: 'M12 4l9 16H3L12 4zM12 10v4M12 17h.01',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6',
} as const

export type IconName = keyof typeof PATHS

export default function Icon({
  name,
  size = 22,
  stroke = 1.8,
  className,
  style,
}: {
  name: IconName
  size?: number
  stroke?: number
  className?: string
  style?: React.CSSProperties
}) {
  if (name in ART_ICONS) {
    return <ArtSvg name={name as ArtName} size={size} className={className} style={style} />
  }
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

/** 色塊右上角淡淡的群組圖案 */
export function GroupPatternMark({ icon, size = 110 }: { icon: IconName | null; size?: number }) {
  if (!icon) return null
  if (icon in ART_ICONS)
    return <ArtSvg name={icon as ArtName} size={size} className="pattern-mark" />
  return (
    <svg
      className="pattern-mark"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[icon]} />
    </svg>
  )
}

type ArtName = keyof typeof ART_ICONS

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
