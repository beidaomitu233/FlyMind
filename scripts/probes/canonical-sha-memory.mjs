// Separate process per mode; synthetic snapshot only, no forced GC or browser.
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {canonicalContentJson} from '../../src/drawing/engine/content-hash.ts'
import {canonicalSHA256} from '../../server/exports/canonical-sha.ts'
const mode=process.argv[2]
if(!['previous','streamed'].includes(mode))throw Error('expected previous or streamed')
const value={schemaVersion:3,content:{id:'synthetic',title:'中文😀'},rendering:{engine:{xml:'<cell a="中文">\n'.repeat(200*1024)}},createdAt:1,updatedAt:2}
const before=process.resourceUsage().maxRSS,start=performance.now()
const hash=mode==='streamed'?canonicalSHA256(value):createHash('sha256').update(canonicalContentJson(value)).digest('hex')
console.log(JSON.stringify({mode,xmlCharacters:value.rendering.engine.xml.length,xmlBytes:Buffer.byteLength(value.rendering.engine.xml),elapsedMs:performance.now()-start,peakBeforeKiB:before,peakKiB:process.resourceUsage().maxRSS,sha256:hash,forcedGC:false}))
