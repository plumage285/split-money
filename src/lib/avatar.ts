/** 大頭貼：裁成正方形、縮到 256×256、壓縮成 JPEG（SPEC 5.11） */

export const AVATAR_SIZE = 256

export interface Crop {
  /** 0 ~ 1：正方形裁切框在可移動範圍中的位置 */
  x: number
  y: number
  /** 1 代表裁切框是圖片的短邊，數字越大越放大 */
  zoom: number
}

export async function loadImage(file: File): Promise<ImageBitmap> {
  // 依照片的拍攝方向轉正（iPhone 直拍的照片）
  return createImageBitmap(file, { imageOrientation: 'from-image' })
}

/** 裁切框在原圖中的位置與大小 */
export function cropRect(width: number, height: number, crop: Crop) {
  const size = Math.min(width, height) / crop.zoom
  return {
    sx: (width - size) * crop.x,
    sy: (height - size) * crop.y,
    size,
  }
}

export function drawCrop(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop) {
  const { sx, sy, size } = cropRect(image.width, image.height, crop)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sx, sy, size, size, 0, 0, canvas.width, canvas.height)
}

export async function renderAvatar(image: ImageBitmap, crop: Crop): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = AVATAR_SIZE
  canvas.height = AVATAR_SIZE
  drawCrop(canvas, image, crop)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('無法處理這張圖片'))),
      'image/jpeg',
      0.85,
    ),
  )
}
