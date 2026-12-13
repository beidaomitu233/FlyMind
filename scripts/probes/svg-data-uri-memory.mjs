// Run each mode as a separate process, never alongside Chromium or other probes.
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {chunkedSvgDataUri} from './svg-data-uri-chunks.mjs'

const [mode, sizeArg = '22'] = process.argv.slice(2)
const mib = Number(sizeArg)
if (!['original', 'chunked'].includes(mode) || !Number.isInteger(mib) || mib < 1 || mib > 32) throw Error('usage: node svg-data-uri-memory.mjs original|chunked [1..32 MiB]')
// Base64-like ASCII approximates the OTF payload in the actual offscreen SVG.
// It is synthetic and does not simulate browser objects, decoding, or image pixels.
const input = '<svg><style>' + 'A'.repeat(mib * 1024 * 1024) + '</style><text>中文😀</text></svg>'
const before = process.memoryUsage().rss
const start = performance.now()
const result = mode === 'original' ? 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(input))) : chunkedSvgDataUri(input)
const elapsedMs = performance.now() - start
// Touch and hash the output so the final string is actually materialized.
const hash = createHash('sha256').update(result).digest('hex')
const elapsedWithHashMs = performance.now() - start
console.log(JSON.stringify({mode, inputUnits: input.length, outputUnits: result.length, elapsedMs, elapsedWithHashMs, beforeRSS: before, afterRSS: process.memoryUsage().rss, maxRSS: process.resourceUsage().maxRSS * 1024, sha256: hash, node: process.version, platform: process.platform}))
