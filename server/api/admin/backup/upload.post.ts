import { createError, defineEventHandler } from 'h3'
import { promises as fs } from 'fs'
import path from 'path'
// @ts-ignore formidable 未随包提供类型声明
import formidable from 'formidable'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { getServerDate } from '~~/server/utils/serverTime'
import { rethrowSanitizedError } from '~~/server/utils/apiError'
import { requireAdminRouteAccess } from '~~/server/utils/admin-route-access'
import { sanitizeUploadedBackupFilename } from '~~/server/utils/backup-restore-policy'

export default defineEventHandler(async (event) => {
  const user = requireAdminRouteAccess(event)
  try {

    // 创建备份目录
    const backupDir = path.join(process.cwd(), 'backups')
    try {
      await fs.access(backupDir)
    } catch {
      await fs.mkdir(backupDir, { recursive: true })
    }

    // 解析上传的文件
    const form = formidable({
      uploadDir: backupDir,
      keepExtensions: true,
      maxFileSize: 100 * 1024 * 1024, // 100MB
      filter: ({ originalFilename }: any) => {
        // 严格按 .json 后缀校验，避免仅凭客户端伪造 MIME 落盘任意扩展名文件
        return typeof originalFilename === 'string' && originalFilename.trim().toLowerCase().endsWith('.json')
      }
    })

    const [fields, files] = await form.parse(event.node.req)

    if (!files.file || !files.file[0]) {
      throw createError({
        statusCode: 400,
        message: '请选择要上传的备份文件'
      })
    }

    const uploadedFile = files.file[0]

    // 验证文件内容
    let backupData
    try {
      const fileContent = await fs.readFile(uploadedFile.filepath, 'utf8')
      backupData = JSON.parse(fileContent)
    } catch (error) {
      // 删除无效文件
      await fs.unlink(uploadedFile.filepath)
      throw createError({
        statusCode: 400,
        message: '备份文件格式无效'
      })
    }

    // 验证备份文件结构
    if (!backupData.metadata && !backupData.users) {
      await fs.unlink(uploadedFile.filepath)
      throw createError({
        statusCode: 400,
        message: '不是有效的备份文件'
      })
    }

    // 生成新的文件名（确保满足备份下载与删除白名单）
    const timestamp = getServerDate().toISOString().replace(/[:.]/g, '-')
    const originalName = uploadedFile.originalFilename || 'backup.json'
    const newFilename = sanitizeUploadedBackupFilename(originalName, timestamp)
    if (!newFilename) {
      await fs.unlink(uploadedFile.filepath)
      throw createError({
        statusCode: 400,
        message: '备份文件名格式无效，仅允许 .json 文件'
      })
    }
    const newFilepath = path.join(backupDir, newFilename)

    // 移动文件到新位置
    await fs.rename(uploadedFile.filepath, newFilepath)

    // 更新备份文件的元数据
    if (backupData.metadata) {
      // 新格式备份文件
      backupData.metadata.uploadedBy = user.username
      backupData.metadata.uploadedAt = getServerDate().toISOString()
      backupData.metadata.originalFilename = originalName
      backupData.metadata.creator = user.username // 确保创建者信息正确
    } else if (backupData.users) {
      // 旧格式备份文件，创建元数据
      backupData.metadata = {
        version: '0.1',
        timestamp: backupData.timestamp || getServerDate().toISOString(),
        creator: user.username,
        uploadedBy: user.username,
        uploadedAt: getServerDate().toISOString(),
        originalFilename: originalName,
        description: '用户数据备份（上传）',
        tables: [{ name: 'users', recordCount: backupData.totalUsers || backupData.users.length }],
        totalRecords: backupData.totalUsers || backupData.users.length
      }
    }

    // 重新保存文件
    await fs.writeFile(newFilepath, JSON.stringify(backupData, null, 2), 'utf8')

    console.log(`管理员 ${user.username} 上传了备份文件：${newFilename}`)

    // 获取文件信息
    const stats = await fs.stat(newFilepath)

    await recordAdminAudit(event, 'backup.upload', {
      targetType: 'backup',
      targetId: newFilename,
      summary: { originalFilename: originalName, size: stats.size }
    })

    return {
      success: true,
      message: '备份文件上传成功',
      backup: {
        filename: newFilename,
        originalFilename: originalName,
        size: stats.size,
        uploadedBy: user.username,
        uploadedAt: getServerDate().toISOString(),
        metadata: backupData.metadata || null
      }
    }
  } catch (error: any) {
    rethrowSanitizedError(error, '上传备份文件失败', '上传备份文件失败:')
  }
})
