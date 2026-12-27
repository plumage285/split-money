/** 判斷執行環境，用於安裝引導（SPEC 3.3） */

const ua = navigator.userAgent

export const isIOS =
  /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isAndroid = /Android/.test(ua)

export const isMobile = isIOS || isAndroid

/** LINE 內建瀏覽器 */
export const isLineInAppBrowser = / Line\//i.test(ua)

/** 是否已經從主畫面以 app 形式開啟 */
export function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** 在 LINE 內建瀏覽器中，改用系統瀏覽器重新開啟目前頁面 */
export function reopenInExternalBrowser() {
  const url = new URL(window.location.href)
  url.searchParams.set('openExternalBrowser', '1')
  window.location.replace(url.toString())
}
