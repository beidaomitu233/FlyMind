// Local diagnostic overlay only; never overwrite lib or a previous experiment.
import {mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cloudCDPOverlay} from './cloud-cdp-overlay-core.mjs'
if(process.argv.length!==2)throw Error('CDP_PROBE_NO_ARGUMENTS')
const project=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),allowed=resolve(project,'output/u40-memory')
if(await realpath(allowed)!==allowed)throw Error('CDP_PROBE_OUTPUT_ROOT')
const original=resolve(project,'lib/server/cloud/http.js')
if(await realpath(original)!==original)throw Error('CDP_PROBE_SOURCE_PATH')
const result=cloudCDPOverlay(await readFile(original)),directory=await mkdtemp(join(allowed,'cloud-cdp-overlay-')),output=join(directory,'http.js')
await writeFile(output,result.output,{flag:'wx',mode:0o600})
console.log(JSON.stringify({output,bytes:result.output.length,sourceSHA256:result.sourceSHA256,overlaySHA256:result.overlaySHA256,note:'probe only; source import replaced with throwing default renderer'}))
