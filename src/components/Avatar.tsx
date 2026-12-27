export default function Avatar({
  name,
  url,
  size = 40,
}: {
  name: string
  url?: string | null
  size?: number
}) {
  const style = { width: size, height: size, fontSize: size * 0.42 }
  if (url) return <img className="avatar" src={url} alt="" style={style} />
  return (
    <div className="avatar placeholder" aria-hidden="true" style={style}>
      {name.slice(0, 1)}
    </div>
  )
}
