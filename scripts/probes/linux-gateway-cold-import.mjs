// Probe only: isolated, fixed compiled gateway; never starts a listener or accesses data.
import {registerHooks} from 'node:module'
import {readFile,readFileSync} from 'node:fs'
import {promisify} from 'node:util'
import {performance} from 'node:perf_hooks'
import {createHash} from 'node:crypto'
const read=promisify(readFile)
const mode=process.argv[2]
if(process.argv.length!==3||!['baseline','candidate'].includes(mode)||process.platform!=='linux'||process.version!=='v22.23.3')throw Error('FIXED_LINUX_NODE_AND_MODE_REQUIRED')
const expected={
 baseline:['dd07d8da84f7f174154ca3db1f4b2e87543d8a2ff6d7620cecc388e83609801b','d31f63b877ff56aa8275d4a314d31bd7c3a636bea71c1993f4cbb4f0573bee54','ea8363afcd8bda418f0736f95902b7bd7263c79929e5fc5daef855b5b184c027'],
 candidate:['67e7d13371b7de4a68d671f9c8d7fb26ab7fc1628adf9a4e34bcc0d911490a51','ad7cdc27eee9d3671f90609408db62bbd8dbbfcce8cbd4f191475a4e903f9a3a','85bb48dbb83d86c95edaec70f1a002b95b24314a4751e4225e53da071002f529'],
}
const files=['drawing-guide.js','mcp-native/server.js','exports/types.js']
const sourceSHA256={}
for(let i=0;i<files.length;i++){
 const digest=createHash('sha256').update(await read('/work/lib/server/'+files[i])).digest('hex')
 if(digest!==expected[mode][i])throw Error('COMPILED_INPUT_SHA_MISMATCH')
 sourceSHA256[files[i]]=digest
}
const loaded=new Set();let resolutions=0
registerHooks({resolve(specifier,context,next){
 const result=next(specifier,context),url=String(result.url).toLowerCase();resolutions++
 if(url.endsWith('/server/store.js'))loaded.add('store')
 if(url.endsWith('/src/drawing/engine/native-canvas.js'))loaded.add('native-canvas')
 if(url.includes('/src/drawing/engine/drawio/'))loaded.add('drawio-engine')
 if(url.includes('/better-sqlite3/')||specifier==='better-sqlite3')loaded.add('better-sqlite3-js')
 if(url.endsWith('.node')&&url.includes('sqlite'))loaded.add('sqlite-native')
 if(url.includes('/playwright-core/')||specifier==='playwright-core')loaded.add('playwright')
 if(url.includes('/sharp/')||specifier==='sharp')loaded.add('sharp')
 return result
}})
function cgroup(name){try{return readFileSync('/sys/fs/cgroup/'+name,'utf8').trim()}catch{return null}}
if(cgroup('memory.max')!=='268435456'||cgroup('memory.swap.max')!=='0')throw Error('CGROUP_LIMIT_MISMATCH')
const started=performance.now()
function sample(phase){const m=process.memoryUsage();return {phase,rss:m.rss,heapUsed:m.heapUsed,external:m.external,cgroupCurrent:cgroup('memory.current'),elapsedMs:Math.round(performance.now()-started)}}
const samples=[sample('before-import')]
const {createCloudMcpGateway}=await import('/work/lib/server/cloud/mcp-gateway.js')
samples.push(sample('after-import'))
const gateway=createCloudMcpGateway({publicOrigin:'http://127.0.0.1:19001',applicationOrigin:'http://127.0.0.1:19002',controlPlaneURL:'http://127.0.0.1:19003',gatewayKey:'probe-only-fixed-key-12345678901234567890',allowInsecureLoopback:true})
samples.push(sample('after-construct'));await gateway.close();samples.push(sample('after-close'))
console.log(JSON.stringify({mode,node:process.version,sourceSHA256,loaded:[...loaded].sort(),resolutions,maxRSSKiB:process.resourceUsage().maxRSS,samples,cgroup:{peak:cgroup('memory.peak'),max:cgroup('memory.max'),swapMax:cgroup('memory.swap.max'),events:cgroup('memory.events')},note:'no listener/network, no forced GC; cgroup includes the timeout wrapper and cache, not host memory; samples are not atomic'}))
