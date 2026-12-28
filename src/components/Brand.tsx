/** 產品標誌與名稱 */
export default function Brand({ size = 36 }: { size?: number }) {
  return (
    <div className="brand">
      <img
        className="brand-logo"
        src="/logo.png"
        alt=""
        width={size}
        height={size}
        style={{ borderRadius: Math.round(size * 0.24) }}
      />
      <span className="brand-name">討債集團</span>
    </div>
  )
}
