// Isolated module probe: fixed synthetic 1x1 PNG, no user data or network.
import {readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'

if(process.platform!=='linux'||process.version!=='v22.23.3'||process.argv.length!==2)throw Error('FIXED_LINUX_NODE_REQUIRED')
function cg(name){try{return readFileSync('/sys/fs/cgroup/'+name,'utf8').trim()}catch{return null}}
if(cg('memory.max')!=='268435456'||cg('memory.swap.max')!=='0')throw Error('CGROUP_LIMIT_MISMATCH')
function stat(){const lines=cg('memory.stat');if(lines===null)return null;const fields={};for(const line of lines.split('\n')){const m=/^(anon|file|shmem) (\d+)$/.exec(line);if(m)fields[m[1]]=Number(m[2])}return fields}
const started=performance.now()
function snapshot(stage){const m=process.memoryUsage();console.log(JSON.stringify({stage,node:process.version,rss:m.rss,heapUsed:m.heapUsed,external:m.external,arrayBuffers:m.arrayBuffers,maxRSSKiB:process.resourceUsage().maxRSS,elapsedMs:Math.round(performance.now()-started),cgroup:{current:cg('memory.current'),peak:cg('memory.peak'),events:cg('memory.events'),stat:stat()}}))}
snapshot('before-import')
try{
 const {default:sharp}=await import('sharp')
 if(sharp.versions?.sharp!=='0.35.5')throw Error('SHARP_VERSION_MISMATCH')
 snapshot('after-import')
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kL9sAAAAASUVORK5CYII=','base64')
 const metadata=await sharp(png).metadata()
 if(metadata.format!=='png'||metadata.width!==1||metadata.height!==1)throw Error('FIXED_PNG_METADATA_MISMATCH')
 snapshot('after-png-metadata')
 console.log(JSON.stringify({status:'ok',sharp:sharp.versions.sharp,vips:sharp.versions.vips,png:{format:metadata.format,width:metadata.width,height:metadata.height,bytes:png.length},note:'no forced GC; cgroup includes timeout wrapper and cache; snapshots non-atomic; not production startup or host-total memory'}))
}catch(error){
 console.log(JSON.stringify({status:'error',name:error instanceof Error?error.name:'Error',code:typeof error?.code==='string'?error.code.slice(0,64):undefined}))
 process.exitCode=1
}
