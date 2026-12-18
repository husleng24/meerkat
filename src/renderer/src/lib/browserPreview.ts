/** 只有独立浏览器预览可以展示样例。桌面端 preload 加载失败也必须报错。 */
export function isBrowserPreview(): boolean {
  return window.meerkat === undefined && !navigator.userAgent.includes('Electron/')
}
