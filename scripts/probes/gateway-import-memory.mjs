// Cold-import measurement of the actual precompiled gateway module only.
// No listener, network, workspace, renderer or user data is opened.
import {registerHooks} from 'node:module'
import {performance} from 'node:perf_hooks'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

if(typeof registerHooks!=='function')throw Error('NODE_REGISTER_HOOKS_REQUIRED')
const [mode,...extra]=process.argv.slice(2)
if(!['baseline','candidate'].includes(mode)||extra.length)throw Error('FIXED_MODE_REQUIRED')
const root=mode==='baseline'?resolve('.'):resolve('output/u40-memory/gateway-import-candidate/application')
const selected=new Set(),counts={resolutions:0}
registerHooks({resolve(specifier,context,nextResolve){
 const result=nextResolve(specifier,context);counts.resolutions++
 const url=String(result.url).replaceAll('\\','/').toLowerCase(),name=String(specifier).toLowerCase()
 if(url.endsWith('/server/store.js'))selected.add('store')
 if(url.endsWith('/src/drawing/engine/native-canvas.js'))selected.add('native-canvas')
 if(url.includes('/src/drawing/engine/drawio/'))selected.add('drawio-engine')
 if(url.includes('/better-sqlite3/')||name==='better-sqlite3')selected.add('better-sqlite3-js')
 if(url.endsWith('.node')&&url.includes('sqlite'))selected.add('sqlite-native')
 if(url.includes('/playwright-core/')||name==='playwright-core')selected.add('playwright')
 if(url.includes('/sharp/')||name==='sharp')selected.add('sharp')
 return result
}})
const sample=phase=>({phase,rss:process.memoryUsage().rss,heapUsed:process.memoryUsage().heapUsed,external:process.memoryUsage().external,elapsedMs:Math.round(performance.now()-started)})
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),started=performance.now(),samples=[sample('before-import')]
const sourceFiles=['lib/server/drawing-guide.js','lib/server/mcp-native/server.js','lib/server/exports/types.js']
const sourceSHA256=Object.fromEntries(await Promise.all(sourceFiles.map(async name=>[name,hash(await readFile(resolve(root,name)))])))
const {createCloudMcpGateway}=await import(pathToFileURL(resolve(root,'lib/server/cloud/mcp-gateway.js')).href)
samples.push(sample('after-import'))
const gateway=createCloudMcpGateway({publicOrigin:'http://127.0.0.1:19001',applicationOrigin:'http://127.0.0.1:19002',controlPlaneURL:'http://127.0.0.1:19003',gatewayKey:'probe-only-fixed-key-12345678901234567890',allowInsecureLoopback:true})
samples.push(sample('after-construct'));await gateway.close();samples.push(sample('after-close'))
console.log(JSON.stringify({mode,node:process.version,platform:process.platform,arch:process.arch,sourceSHA256,loaded:[...selected].sort(),resolutions:counts.resolutions,maxRSS:process.resourceUsage().maxRSS,samples,note:'single process no forced GC; no network/listener; Node RSS is not process-tree or cgroup memory'}))
