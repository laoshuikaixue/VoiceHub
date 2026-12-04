// 通用文件直传流程：登记会话 → 浏览器 PUT → 服务端完成校验。
export function createStorageUploadError() {
  return Object.assign(new Error('文件上传失败'), { data: { code: 'STORAGE_OPERATION_FAILED' } })
}

function putFile(signed, file, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('PUT', signed.uploadUrl)
    request.timeout = 15 * 60 * 1000
    for (const [name, value] of Object.entries(signed.headers || {})) request.setRequestHeader(name, String(value))
    request.upload.onprogress = (event) => {
      if (!event.lengthComputable || !onProgress) return
      onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
    }
    const fail = () => reject(createStorageUploadError())
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : fail())
    request.onerror = request.ontimeout = request.onabort = fail
    signal?.addEventListener('abort', () => request.abort(), { once: true })
    request.send(file)
  })
}

export async function uploadStorageFile(endpoint, file, options = {}) {
  const { signal, onProgress, onPhase, onSession } = options
  onPhase?.('uploading')
  const signed = await $fetch(endpoint, {
    method: 'POST', signal, retry: 0, body: { fileName: file.name, fileSize: file.size }
  })
  if (!signed?.fileId || !signed.uploadUrl) throw createStorageUploadError()
  onSession?.(signed.fileId)
  await putFile(signed, file, signal, onProgress)
  onPhase?.('verifying')
  const result = await $fetch(`${endpoint}/${signed.fileId}/complete`, { method: 'POST', signal, retry: 0 })
  return { ...result, fileId: result?.fileId || signed.fileId }
}
