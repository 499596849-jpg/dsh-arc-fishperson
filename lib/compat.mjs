/**
 * 伪人插件（dsh-douyin-browser-local）版本兼容判定。
 *
 * 本插件按 1.x 的 state / 记忆契约读取；1.4.4 起字段齐全，1.5.0 已逐项对齐。
 * 规则：
 *   < 1.4.4        太旧：缺 video-usage / needs_user 等，建议升级
 *   1.4.4 – 1.5.x  已支持（1.5.5 为实测对齐基线（小镇 RC.2 兼容包，基于作者 1.5.4））
 *   1.6.x – 1.x    未实测：按 1.x 契约尝试读取，状态里标提醒
 *   >= 2.0.0       契约未知：安全降级，状态里标不支持
 */

export const DOUYIN_MIN_SUPPORTED = '1.4.4'
export const DOUYIN_TESTED = '1.5.5'
export const DOUYIN_UNTESTED_FROM = '1.6.0'
export const DOUYIN_UNSUPPORTED_FROM = '2.0.0'

function parseParts(text) {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i.exec(String(text == null ? '' : text).trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)]
}

/** 版本比较：a<b 返回 -1，相等 0，a>b 返回 1；无法解析返回 null。 */
export function compareVersions(a, b) {
  const left = parseParts(a)
  const right = parseParts(b)
  if (!left || !right) return null
  for (let index = 0; index < 3; index += 1) {
    if (left[index] < right[index]) return -1
    if (left[index] > right[index]) return 1
  }
  return 0
}

/**
 * 判定已安装的伪人插件版本与本插件的兼容程度。
 * @returns {{level: 'missing'|'unknown'|'too-old'|'ok'|'untested'|'unsupported', version: string, min: string, tested: string, note: string}}
 */
export function assessDouyinVersion(version) {
  const text = String(version == null ? '' : version).trim()
  const base = { version: text, min: DOUYIN_MIN_SUPPORTED, tested: DOUYIN_TESTED }
  if (!text) {
    return { ...base, level: 'missing', note: '未检测到伪人插件安装版本（Linux 上不装也能用 QQ 通道与记忆互通）。' }
  }
  if (!parseParts(text)) {
    return { ...base, level: 'unknown', note: `版本号「${text}」无法解析，按 1.x 契约尝试读取。` }
  }
  if (compareVersions(text, DOUYIN_MIN_SUPPORTED) < 0) {
    return {
      ...base,
      level: 'too-old',
      note: `伪人插件 ${text} 太旧（需要 >= ${DOUYIN_MIN_SUPPORTED}），建议升级；升级前先跑 scripts/check-douyin-upgrade.mjs。`,
    }
  }
  if (compareVersions(text, DOUYIN_UNSUPPORTED_FROM) >= 0) {
    return {
      ...base,
      level: 'unsupported',
      note: `伪人插件 ${text} 属于 2.x 契约，本插件未适配；已按 1.x 契约安全降级读取，升级后建议先看 persona_health。`,
    }
  }
  if (compareVersions(text, DOUYIN_UNTESTED_FROM) >= 0) {
    return {
      ...base,
      level: 'untested',
      note: `伪人插件 ${text} 未实测（对齐基线 ${DOUYIN_TESTED}），按 1.x 契约读取；遇到异常先跑 scripts/douyin-compat.mjs。`,
    }
  }
  return {
    ...base,
    level: 'ok',
    note: text === DOUYIN_TESTED ? `已对齐 ${DOUYIN_TESTED}。` : `兼容 1.x 契约（已对齐基线 ${DOUYIN_TESTED}）。`,
  }
}

/** 看门狗状态：只有 ok/missing 不打扰，其余给提醒。 */
export function compatibilityCheckStatus(level) {
  if (level === 'ok' || level === 'missing') return 'ok'
  return 'warn'
}
