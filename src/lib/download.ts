/** 把内容存成文件下载。稍后才释放地址,立即释放时下载可能还没开始 */
export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
