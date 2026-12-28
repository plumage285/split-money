import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import { useIsAdmin } from '../data/admin'
import { clearLocalData } from '../data/db'
import OfflineHint from '../components/OfflineHint'
import { useMe, useOnline } from '../data/hooks'
import { updateProfile, uploadAvatar } from '../data/profileMutations'
import { stopSync } from '../data/sync'
import { drawCrop, loadImage, renderAvatar, type Crop } from '../lib/avatar'
import { describeError } from '../lib/errors'
import { supabase } from '../lib/supabase'

async function signOut() {
  if (!confirm('確定要登出嗎？尚未同步的資料會遺失。')) return
  stopSync()
  await supabase.auth.signOut()
  await clearLocalData()
}

/** 設定分頁（SPEC 5.11） */
export default function SettingsPage() {
  const me = useMe()
  const [editingName, setEditingName] = useState(false)
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const [busy, setBusy] = useState(false)
  const online = useOnline()
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // 管理後台入口只給管理員（SPEC 3.4.1）
  const isAdmin = useIsAdmin(online)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (e) {
      setError(describeError((e as Error).message))
      return false
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    try {
      setImage(await loadImage(file))
    } catch {
      setError('無法讀取這張圖片，請換一張試試')
    }
  }

  return (
    <section>
      <header className="page-header">
        <h1>設定</h1>
      </header>

      {error && <p className="notice error">{error}</p>}

      {me && (
        <div className="profile-card card">
          <button
            className="avatar-button"
            disabled={busy || !online}
            onClick={() => fileInput.current?.click()}
            aria-label="更換大頭貼"
          >
            <Avatar name={me.displayName} url={me.avatarUrl} size={88} />
            <span className="avatar-edit">
              <Icon name="camera" size={18} stroke={1.8} />
            </span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              pickFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />

          {editingName ? (
            <NameEditor
              initial={me.displayName}
              busy={busy}
              onCancel={() => setEditingName(false)}
              onSave={async (name) => {
                if (await run(() => updateProfile(name, me.avatarUrl))) setEditingName(false)
              }}
            />
          ) : (
            <div className="profile-name-row">
              <span className="profile-name">{me.displayName}</span>
              <button
                className="button small outline"
                disabled={!online}
                onClick={() => setEditingName(true)}
              >
                修改名稱
              </button>
              <OfflineHint show={!online} text="需要連上網路才能修改大頭貼和名稱" />
            </div>
          )}
        </div>
      )}

      <ul className="list">
        <li>
          <Link className="list-item" to="/settings/family">
            <span className="tint green">
              <Icon name="family" size={20} stroke={1.6} />
            </span>
            <span className="grow">家庭</span>
            <Icon name="chev" size={18} stroke={2} className="muted" />
          </Link>
        </li>
        {isAdmin && (
          <li>
            <Link className="list-item" to="/settings/admin">
              <span className="tint blue">
                <Icon name="shield" size={20} stroke={1.6} />
              </span>
              <span className="grow">管理後台</span>
              <span className="tag admin">管理員</span>
              <Icon name="chev" size={18} stroke={2} className="muted" />
            </Link>
          </li>
        )}
        <li>
          <button className="list-item" onClick={signOut}>
            <span className="tint orange">
              <Icon name="logout" size={20} stroke={1.6} />
            </span>
            <span className="grow">登出</span>
          </button>
        </li>
      </ul>

      {/* 圖示授權標註（SPEC 5.14） */}
      <p className="hint credits">
        部分圖示來自{' '}
        <a href="https://phosphoricons.com" target="_blank" rel="noreferrer">
          Phosphor Icons
        </a>
        （MIT）和{' '}
        <a href="https://github.com/CyCraft/pepicons" target="_blank" rel="noreferrer">
          Pepicons
        </a>
        ，作者 CyCraft（
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>
        ）
      </p>

      {image && me && (
        <AvatarCropper
          image={image}
          busy={busy}
          onCancel={() => setImage(null)}
          onSave={async (crop) => {
            const ok = await run(async () =>
              uploadAvatar(await renderAvatar(image, crop), me.displayName, me.avatarUrl),
            )
            if (ok) setImage(null)
          }}
        />
      )}
    </section>
  )
}

function NameEditor({
  initial,
  busy,
  onCancel,
  onSave,
}: {
  initial: string
  busy: boolean
  onCancel: () => void
  onSave: (name: string) => void
}) {
  const [name, setName] = useState(initial)
  const trimmed = name.trim()
  return (
    <div className="name-editor">
      <input
        className="input"
        value={name}
        maxLength={30}
        autoFocus
        onChange={(e) => setName(e.target.value)}
      />
      <p className="hint">名稱不能和其他使用者重複。</p>
      <div className="row">
        <button className="button secondary" disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button
          className="button primary"
          disabled={busy || !trimmed || trimmed === initial}
          onClick={() => onSave(trimmed)}
        >
          儲存
        </button>
      </div>
    </div>
  )
}

/** 選擇大頭貼的範圍：拖曳移動、滑桿縮放 */
function AvatarCropper({
  image,
  busy,
  onCancel,
  onSave,
}: {
  image: ImageBitmap
  busy: boolean
  onCancel: () => void
  onSave: (crop: Crop) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [crop, setCrop] = useState<Crop>({ x: 0.5, y: 0.5, zoom: 1 })
  const drag = useRef<{ px: number; py: number; crop: Crop } | null>(null)

  useEffect(() => {
    if (canvas.current) drawCrop(canvas.current, image, crop)
  }, [image, crop])

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !canvas.current) return
    const box = canvas.current.getBoundingClientRect()
    const shortSide = Math.min(image.width, image.height)
    const size = shortSide / drag.current.crop.zoom
    // 螢幕上移動的距離換算成裁切框在可移動範圍中的比例
    const scale = size / box.width
    const rangeX = image.width - size
    const rangeY = image.height - size
    const dx = ((e.clientX - drag.current.px) * scale) / (rangeX || 1)
    const dy = ((e.clientY - drag.current.py) * scale) / (rangeY || 1)
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    setCrop({
      ...drag.current.crop,
      x: rangeX ? clamp(drag.current.crop.x - dx) : 0.5,
      y: rangeY ? clamp(drag.current.crop.y - dy) : 0.5,
    })
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h2>調整大頭貼</h2>
        <canvas
          ref={canvas}
          width={512}
          height={512}
          className="crop-canvas"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { px: e.clientX, py: e.clientY, crop }
          }}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        <p className="hint">拖曳照片調整位置</p>
        <label className="field">
          <span>縮放</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={crop.zoom}
            onChange={(e) => setCrop({ ...crop, zoom: Number(e.target.value) })}
          />
        </label>
        <div className="row">
          <button className="button secondary" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button className="button primary" disabled={busy} onClick={() => onSave(crop)}>
            {busy ? '上傳中…' : '使用這張'}
          </button>
        </div>
      </div>
    </div>
  )
}
