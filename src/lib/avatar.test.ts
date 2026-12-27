import { describe, expect, it } from 'vitest'
import { cropRect } from './avatar'

describe('cropRect', () => {
  it('預設取橫向照片正中間的正方形', () => {
    expect(cropRect(400, 200, { x: 0.5, y: 0.5, zoom: 1 })).toEqual({ sx: 100, sy: 0, size: 200 })
  })

  it('放大兩倍時裁切框是短邊的一半，可以移到邊緣', () => {
    expect(cropRect(400, 200, { x: 0, y: 1, zoom: 2 })).toEqual({ sx: 0, sy: 100, size: 100 })
  })
})
