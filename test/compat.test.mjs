import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DOUYIN_MIN_SUPPORTED,
  DOUYIN_TESTED,
  assessDouyinVersion,
  compareVersions,
  compatibilityCheckStatus,
} from '../lib/compat.mjs'

test('compareVersions：补零、v 前缀、大小关系', () => {
  assert.equal(compareVersions('1.5.0', '1.5.0'), 0)
  assert.equal(compareVersions('1.4.4', '1.5.0'), -1)
  assert.equal(compareVersions('1.5.1', '1.5.0'), 1)
  assert.equal(compareVersions('v1.5', '1.5.0'), 0)
  assert.equal(compareVersions('2.0', '1.99.99'), 1)
  assert.equal(compareVersions('abc', '1.0.0'), null)
  assert.equal(compareVersions('', '1.0.0'), null)
})

test('assessDouyinVersion：各版本分支', () => {
  assert.equal(assessDouyinVersion('').level, 'missing')
  assert.equal(assessDouyinVersion('1.4.3').level, 'too-old')
  assert.equal(assessDouyinVersion('1.4.4').level, 'ok')
  assert.equal(assessDouyinVersion(DOUYIN_TESTED).level, 'ok')
  assert.equal(assessDouyinVersion('1.5.9').level, 'ok')
  assert.equal(assessDouyinVersion('1.6.0').level, 'untested')
  assert.equal(assessDouyinVersion('2.0.0').level, 'unsupported')
  assert.equal(assessDouyinVersion('v2.1.0').level, 'unsupported')
  assert.equal(assessDouyinVersion('nightly').level, 'unknown')
})

test('assessDouyinVersion：提示含最小/基线版本', () => {
  const old = assessDouyinVersion('1.3.0')
  assert.equal(old.min, DOUYIN_MIN_SUPPORTED)
  assert.equal(old.tested, DOUYIN_TESTED)
  assert.match(old.note, /check-douyin-upgrade/)

  const future = assessDouyinVersion('1.6.2')
  assert.match(future.note, /douyin-compat/)

  const tooNew = assessDouyinVersion('3.0.0')
  assert.match(tooNew.note, /2\.x|1\.x/)
})

test('compatibilityCheckStatus：只有 ok/missing 记为通过', () => {
  assert.equal(compatibilityCheckStatus('ok'), 'ok')
  assert.equal(compatibilityCheckStatus('missing'), 'ok')
  for (const level of ['too-old', 'untested', 'unsupported', 'unknown']) {
    assert.equal(compatibilityCheckStatus(level), 'warn', level)
  }
})
