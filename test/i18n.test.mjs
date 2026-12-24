/** 词典与界面一致:界面用到的文字四种语言都有词条,词典里没有多余的词条 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { load } from './helper.mjs'

const sources = () => ['src', 'src/lib', 'src/components'].flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && f !== 'i18n.ts').map((f) => `${d}/${f}`))

test('t() 用到的文字都有繁中、日文、英文', async () => {
  const { setLang, t } = await load('/src/lib/i18n.ts')
  const missing = []
  setLang('en') // 词条是三种译文一组,英文没有就是整条没有
  for (const f of sources()) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    for (const call of src.matchAll(/\bt\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g))
      for (const [, , text] of call[1].matchAll(/(['"])((?:(?!\1).)*\p{Script=Han}(?:(?!\1).)*)\1/gu))
        if (/\p{Script=Han}/u.test(t(text))) missing.push(`${f}: ${text}`)
  }
  setLang('zh-Hans')
  assert.deepEqual([...new Set(missing)], [])
})

/** 去掉注释:注释里引号括起来的文字不算引用 */
const code = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')

test('词典里没有界面已经不用的词条', async () => {
  const { dictKeys } = await load('/src/lib/i18n.ts')
  // 文字可能写在数组、对象里再交给 t(),所以按“源码里有没有这个字符串”判断
  const all = sources().map(code).join('\n')
  assert.deepEqual(dictKeys().filter((k) => !all.includes(`'${k}'`) && !all.includes(`"${k}"`)), [])
})
