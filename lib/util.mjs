/** 小工具：只依赖 Node 内置模块，供各模块共用。 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export function exists(file) {
  try { return fs.existsSync(file) } catch { return false }
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function readText(file, maxBytes = 1024 * 1024) {
  const stat = fs.statSync(file)
  if (!stat.isFile()) throw new Error(`${file} 不是文件`)
  const fd = fs.openSync(file, 'r')
  try {
    const length = Math.min(stat.size, maxBytes)
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, 0)
    return buffer.toString('utf8').replace(/^\uFEFF/, '')
  } finally {
    fs.closeSync(fd)
  }
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(readText(file, 8 * 1024 * 1024))
  } catch {
    return fallback
  }
}

export function readJsonState(file) {
  try {
    return { ok: true, value: JSON.parse(readText(file, 8 * 1024 * 1024)) }
  } catch (error) {
    return { ok: false, value: null, error: String((error && error.message) || error) }
  }
}

/** 原子写 JSON：先写临时文件再替换，避免半截文件被别的进程读到。 */
export function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file))
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  try {
    fs.renameSync(temp, file)
  } catch (error) {
    try { fs.unlinkSync(temp) } catch {}
    throw error
  }
  return file
}

export function sha256Short(value, length = 24) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, length)
}

export function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  } catch {
    return ''
  }
}

export function clampInt(value, minimum, maximum, fallback) {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) return fallback
  return Math.min(maximum, Math.max(minimum, number))
}

export function clampText(value, maximum) {
  const text = String(value == null ? '' : value)
  return text.length > maximum ? `${text.slice(0, maximum)}…` : text
}

/** 只压缩空白，不改变内容语义。 */
export function compact(text, maximum = 600) {
  const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim()
  return clampText(value, maximum)
}

/** 去掉容易进记忆库的凭据；其余内容原样保留。 */
export function scrubSecrets(input) {
  let text = String(input == null ? '' : input)
  text = text.replace(/sk-[A-Za-z0-9_-]{16,}/g, '[凭据已隐去]')
  text = text.replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, '[凭据已隐去]')
  text = text.replace(/AKIA[0-9A-Z]{16}/g, '[凭据已隐去]')
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [凭据已隐去]')
  text = text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[私钥已隐去]')
  text = text.replace(/((?:cookie|set-cookie)\s*[:=：]\s*)[^\r\n]+/gi, '$1[凭据已隐去]')
  text = text.replace(/((?:api[_-]?key|app[_-]?secret|client[_-]?secret|access[_-]?token|refresh[_-]?token|password|passwd|密码|口令|密钥)\s*[:=：]\s*)([^\s，。;；,]{6,})/gi, '$1[凭据已隐去]')
  return text
}

export function dateInShanghai(now = Date.now()) {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10)
}

export function hourInShanghai(now = Date.now()) {
  return Number(new Date(now + 8 * 3600_000).toISOString().slice(11, 13))
}

export function isPidAlive(pid) {
  const value = Number(pid)
  if (!Number.isSafeInteger(value) || value < 1) return false
  try {
    process.kill(value, 0)
    return true
  } catch (error) {
    return error && error.code === 'EPERM'
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function formatError(error) {
  return String((error && error.message) || error || '未知错误').slice(0, 500)
}
