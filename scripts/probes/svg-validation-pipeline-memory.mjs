// Isolated sequential child processes, no browser or production data.
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {resolve} from 'node:path'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {RUNTIME_FONT_FILE} from '../../src/drawing/engine/runtime-assets.ts'
import {runHeavyWork,readVerifiedSVG,transferSVGProof,svgInputJSONBytes} from '../../server/heavy-work/runner.ts'
const mode=process.argv[2]
if(!['previous','reuse'].includes(mode))throw Error('expected previous or reuse')
const source='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><text font-family="Arial">流程 ❤️</text></svg>'
const start=performance.now(),packaged=await runHeavyWork('svg-fonts',{svg:source,fontFile:resolve(resolveRuntimeAssets().fontRoot,RUNTIME_FONT_FILE)})
const rendered={svg:packaged.svg};transferSVGProof(packaged,rendered)
if(mode==='previous')await runHeavyWork('svg-metadata',{svg:rendered.svg})
else{const svg=readVerifiedSVG(rendered);if(svg===undefined||svgInputJSONBytes('svg-metadata',{svg})>96*1024*1024)throw Error('not eligible')}
console.log(JSON.stringify({mode,childProcesses:mode==='previous'?2:1,bytes:Buffer.byteLength(rendered.svg),sha256:createHash('sha256').update(rendered.svg).digest('hex'),elapsedMs:performance.now()-start,parentMaxRSSKiB:process.resourceUsage().maxRSS,forcedGC:false}))
