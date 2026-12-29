/** 键盘焦点边框回归测试：样式表中不得用 outline: none 掩盖键盘焦点，全局 :focus-visible 需覆盖 summary、select 和 [tabindex] */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

test('样式表中不使用 outline: none 隐藏焦点边框', () => {
  for (const file of ['src/styles.css', 'src/components/discuss.css']) {
    const css = read(file)
    assert.equal(/\boutline\s*:\s*(?:none|0)\b/i.test(css), false, `${file} 仍包含 outline: none`)
  }
})

test('全局 :focus-visible 规则包含 summary、select 和 [tabindex]，且好友输入框有聚焦边框', () => {
  const css = read('src/styles.css')
  const m = css.match(/:where\(([^)]+)\):focus-visible\s*\{[^}]*outline\s*:\s*2px\s+solid\s+var\(--pink\)/)
  assert.ok(m, '未找到全局 :where(...):focus-visible 规则')
  for (const sel of ['button', 'a', 'input', 'textarea', 'select', 'summary', '[tabindex]']) {
    assert.ok(m[1].includes(sel), `全局 :focus-visible 缺少 ${sel}`)
  }
  assert.match(css, /\.friend-add\s+input:focus\s*\{[^}]*border-color\s*:\s*var\(--pink\)/)
})
