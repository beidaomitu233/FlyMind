// Offline fixed-sample comparison. It never launches Chromium or writes data.
import {readFile,lstat,realpath} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {compareRGBA} from './cdp-screenshot-compare.mjs'
const [name,...extra]=process.argv.slice(2)
if(!/^linux-viewer-cdp-viewer-technical-(?:page-subset-)?screenshot-[1-9]\d*\.log$/.test(name??'')||extra.length)throw Error('FIXED_LOG_REQUIRED')
const root=resolve('output/u40-memory');if(await realpath(root)!==root)throw Error('FIXED_LOG_REQUIRED')
const readFixed=async(filename,max)=>{const path=join(root,filename),info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size>max||await realpath(path)!==path)throw Error('FIXED_INPUT_INVALID');return readFile(path)}
const hash=value=>createHash('sha256').update(value).digest('hex'),log=await readFixed(name,2*1024*1024)
// Windows PowerShell 5 writes redirected logs as UTF-16LE; retain the original
// log and decode its explicit BOM instead of rewriting test evidence.
const logText=log.length>=2&&log[0]===0xff&&log[1]===0xfe?log.subarray(2).toString('utf16le'):log.toString('utf8')
const results=logText.trim().split('\n').map(line=>JSON.parse(line)).filter(value=>value.kind==='result')
if(results.length!==1||results[0].reason!=='completed'||!results[0].cleanupVerified||results[0].outputTruncated||results[0].probe?.ok!==true||results[0].probe?.pngMode!=='component-screenshot'||results[0].probe?.sample!=='fixed-technical')throw Error('SCREENSHOT_NOT_COMPLETED')
const out=results[0].probe.output,uri=out?.pngDataURI
if(typeof uri!=='string'||uri.length>512*1024||!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(uri))throw Error('SCREENSHOT_INVALID')
const candidate=Buffer.from(uri.slice('data:image/png;base64,'.length),'base64')
if(candidate.length!==out.pngBytes||hash(candidate)!==out.pngSHA256||out.width!==1842||out.height!==1568)throw Error('SCREENSHOT_INVALID')
sharp.concurrency(1);sharp.cache(false)
const decode=async data=>{const result=await sharp(data,{limitInputPixels:4*1024*1024}).ensureAlpha().raw().toBuffer({resolveWithObject:true});if(result.info.width!==1842||result.info.height!==1568||result.info.channels!==4)throw Error('SCREENSHOT_INVALID');return result.data}
const actual=await decode(candidate),comparisons={}
for(const [label,file,bytes,sha256] of [
 ['nativeCanvas','viewer-technical-subset-native-only.png',257516,'8984dd9fc9fcc8bb4185152d35652393ec7d87f4affa8b6556e8d909e7dd66eb'],
 ['otfPageScreenshot','viewer-product-technical-full.png',167684,'0ce001045bbe14f9da16b6d6d39c46d8099075b0e569034350db58ce6368bee9']
]){const baseline=await readFixed(file,bytes);if(baseline.length!==bytes||hash(baseline)!==sha256)throw Error('BASELINE_MISMATCH');const rgba=await decode(baseline);comparisons[label]={sha256,...compareRGBA(actual,rgba,1842,1568)}}
console.log(JSON.stringify({ok:true,candidateSHA256:hash(candidate),comparisons,note:'fixed sample, distinct rendering methods; no editor-equivalence conclusion'}))
