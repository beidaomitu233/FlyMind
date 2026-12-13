import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chunkedSvgDataUri} from '../scripts/probes/svg-data-uri-chunks.mjs'

const original = value => 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(value)))

test('reference expression is still present in pinned draw.io vendor', () => {
  const vendor = readFileSync(new URL('../resources/drawio/vendor/js/app.min.js', import.meta.url), 'utf8')
  assert.ok(vendor.includes('Editor.createSvgDataUri=function(k){return"data:image/svg+xml;base64,"+btoa(unescape(encodeURIComponent(k)))}'))
})

test('chunk encoding matches vendor including all byte padding and surrogate boundaries', () => {
  const cases = ['', 'a', 'ab', 'abc', 'abcd', 'abcde', '中文', 'é😀𠮷', '<svg>\0\n"&</svg>', 'x'.repeat(65535) + '😀尾']
  for (const units of [1, 2, 3, 4, 7, 64, 65536]) for (const value of cases) {
    assert.equal(chunkedSvgDataUri(value, units), original(value), `chunk=${units}, length=${value.length}`)
  }
})

test('unpaired surrogates preserve the vendor URIError even across boundaries', () => {
  for (const value of ['\ud800', '\udfff', 'a\ud800b', 'a\udfffb', '\ud800\ud800', '\udfff\udc00', 'x'.repeat(65535) + '\ud800x']) {
    assert.throws(() => original(value), URIError)
    for (const units of [1, 2, 3, 65536]) assert.throws(() => chunkedSvgDataUri(value, units), URIError)
  }
})

test('deterministic valid Unicode corpus matches the original for varied chunk sizes', () => {
  let seed = 123456789
  const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  const symbols = ['a', '中', 'é', '😀', '𠮷', '\0', '\n', '"', '&', 'z']
  for (let i = 0; i < 300; i++) {
    let value = ''
    for (let n = next() % 100; n > 0; n--) value += symbols[next() % symbols.length]
    const expected = original(value)
    for (const units of [1, 2, 3, 5, 13]) assert.equal(chunkedSvgDataUri(value, units), expected)
  }
})
