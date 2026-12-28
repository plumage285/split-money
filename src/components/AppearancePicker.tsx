import { GROUP_COLORS, GROUP_PATTERNS, groupColor, groupPattern } from '../lib/groupTheme'
import Icon, { GroupPatternMark } from './Icon'

/** 群組顏色與背景圖案的選擇器，上方即時預覽 */
export default function AppearancePicker({
  name,
  color,
  pattern,
  onChange,
}: {
  name: string
  color: string
  pattern: string
  onChange: (color: string, pattern: string) => void
}) {
  return (
    <div className="appearance">
      <div className="group-card preview" style={{ background: groupColor(color).base }}>
        <GroupPatternMark icon={groupPattern(pattern).icon} size={96} />
        <span className="group-card-name">{name || '群組名稱'}</span>
        <span className="group-card-meta">預覽・群組成員都可以修改</span>
      </div>

      <div className="field">
        <span>顏色</span>
        <div className="swatches" role="radiogroup" aria-label="顏色">
          {GROUP_COLORS.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={color === c.key}
              aria-label={c.label}
              className={`swatch ${color === c.key ? 'selected' : ''}`}
              style={{ background: c.base }}
              onClick={() => onChange(c.key, pattern)}
            />
          ))}
        </div>
      </div>

      <div className="field">
        <span>背景圖案</span>
        <div className="patterns" role="radiogroup" aria-label="背景圖案">
          {GROUP_PATTERNS.map((p) => (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={pattern === p.key}
              className={`pattern-option ${pattern === p.key ? 'selected' : ''}`}
              onClick={() => onChange(color, p.key)}
            >
              {p.icon ? (
                <Icon name={p.icon} size={24} stroke={1.5} />
              ) : (
                <span className="pattern-none" />
              )}
              {p.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
