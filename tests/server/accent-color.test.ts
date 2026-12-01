import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildAccentCssText,
  buildAccentCssVars,
  normalizeHexColor
} from '../../app/utils/accent-color.ts'

test('normalizeHexColor 归一化 #RGB/#RRGGBB，非法值返回 null', () => {
  assert.equal(normalizeHexColor('#39C5BB'), '#39c5bb')
  assert.equal(normalizeHexColor('#3cb'), '#33ccbb')
  assert.equal(normalizeHexColor('39c5bb'), null)
  assert.equal(normalizeHexColor('#39c5b'), null)
  assert.equal(normalizeHexColor(null), null)
})

test('buildAccentCssVars 生成完整强调色变量', () => {
  const vars = buildAccentCssVars('#39c5bb')
  assert.ok(vars)
  assert.equal(vars['--primary'], '#39c5bb')
  assert.equal(vars['--accent-color'], '#39c5bb')
  assert.equal(vars['--color-accent'], '#39c5bb')
  assert.match(vars['--primary-hover'], /color-mix/)
  assert.match(vars['--primary-10'], /color-mix/)
})

test('buildAccentCssText 使用 html:root[data-theme] 覆盖主题变量', () => {
  const css = buildAccentCssText('#39c5bb')
  assert.match(css, /^html:root\[data-theme\]\{/)
  assert.match(css, /--primary:#39c5bb/)
  assert.match(css, /--selection-bg:/)
})

test('buildAccentCssText 对空值和非法值返回空串', () => {
  assert.equal(buildAccentCssText(null), '')
  assert.equal(buildAccentCssText(''), '')
  assert.equal(buildAccentCssText('not-a-color'), '')
})
