// Evaluation only; isolated font-packaging and metadata checks, no browser/user data.
import {performance} from 'node:perf_hooks'
import {resolve} from 'node:path'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {RUNTIME_FONT_FILE} from '../../src/drawing/engine/runtime-assets.ts'
import {inspectSVGCPU,packageSVGCPU} from '../../server/heavy-work/svg.ts'
import {createHash} from 'node:crypto'
const mode=process.argv[2]
if(!['packaging','combined'].includes(mode))throw Error('expected packaging or combined')
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><text font-family="Arial">流程 ❤️</text></svg>'
const input={svg,fontFile:resolve(resolveRuntimeAssets().fontRoot,RUNTIME_FONT_FILE)}
const start=performance.now(),packaged=await packageSVGCPU(input)
if(mode==='combined')inspectSVGCPU(packaged)
console.log(JSON.stringify({mode,bytes:Buffer.byteLength(packaged.svg),metadataValid:packaged.metadataValid,sha256:createHash('sha256').update(packaged.svg).digest('hex'),elapsedMs:performance.now()-start,maxRSSKiB:process.resourceUsage().maxRSS,forcedGC:false}))
