/**
 * 极简、确定性的 ZIP 写入器（不依赖外部命令，跨平台）。
 *
 * 固定日期/时间、固定文件顺序、UTF-8 文件名，同一份源码每次打出同一个 SHA256。
 * 只支持 deflate，足够发布插件包用。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

// ZIP 固定时间：2026-01-01 00:00:00（DOS 时间从 1980 起算）
const DOS_TIME = 0
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let k = 0; k < 8; k += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[n] = value >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * 把目录打包成 zip。
 * @param {string} sourceDir 要打包的目录
 * @param {string} target 目标 zip 路径
 * @param {{rootName?: string, exclude?: (name: string, fullPath: string) => boolean}} options
 * @returns {{entries: number, bytes: number}}
 */
export function writeZip(sourceDir, target, { rootName = path.basename(sourceDir), exclude = () => false } = {}) {
  const files = []
  const walk = (dir, relative) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (exclude(entry.name, full)) continue
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(full, name)
      else if (entry.isFile()) files.push({ name: `${rootName}/${name}`, size: fs.statSync(full).size, data: fs.readFileSync(full) })
    }
  }
  walk(sourceDir, '')

  const chunks = []
  const central = []
  let offset = 0
  for (const file of files) {
    const nameBuffer = Buffer.from(file.name, 'utf8')
    const compressed = zlib.deflateRawSync(file.data, { level: 9 })
    const crc = crc32(file.data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    local.writeUInt16LE(8, 8) // deflate
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(file.data.length, 22)
    local.writeUInt16LE(nameBuffer.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBuffer, compressed)

    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0x0800, 8)
    header.writeUInt16LE(8, 10)
    header.writeUInt16LE(DOS_TIME, 12)
    header.writeUInt16LE(DOS_DATE, 14)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(compressed.length, 20)
    header.writeUInt32LE(file.data.length, 24)
    header.writeUInt16LE(nameBuffer.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE(0, 38)
    header.writeUInt32LE(offset, 42)
    central.push(Buffer.concat([header, nameBuffer]))
    offset += local.length + nameBuffer.length + compressed.length
  }

  const centralBuffer = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, Buffer.concat([...chunks, centralBuffer, end]))
  return { entries: files.length, bytes: fs.statSync(target).size }
}
