/** 界面里直接写在 t('…') 里的文字,四种语言都要有词条 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { load } from './helper.mjs'

test('t() 用到的文字都有繁中、日文、英文', async () => {
  const { setLang, t } = await load('/src/lib/i18n.ts')
  const files = ['src', 'src/lib', 'src/components'].flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && f !== 'i18n.ts').map((f) => `${d}/${f}`))
  const missing = []
  setLang('en') // 词条是三种译文一组,英文没有就是整条没有
  for (const f of files) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    for (const call of src.matchAll(/\bt\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g))
      for (const [, , text] of call[1].matchAll(/(['"])((?:(?!\1).)*\p{Script=Han}(?:(?!\1).)*)\1/gu))
        if (/\p{Script=Han}/u.test(t(text))) missing.push(`${f}: ${text}`)
  }
  setLang('zh-Hans')
  assert.deepEqual([...new Set(missing)], [])
})
