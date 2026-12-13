// Fixed synthetic inputs only. One direct/child/cancel case per isolated container.
import {readFileSync} from 'node:fs'
import {fork} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createHash} from 'node:crypto'

const sha=value=>createHash('sha256').update(value).digest('hex')
const fail=code=>Object.assign(Error(code),{code})
if(process.platform!=='linux'||process.version!=='v22.23.3')throw fail('FIXED_LINUX_NODE_REQUIRED')
const [mode,kind,...extra]=process.argv.slice(2)
const validCases=['valid','truncated','corrupt','nonpng','large']
if(extra.length||!['direct','child','cancel','internal-child'].includes(mode)||(mode==='internal-child'?kind!==undefined:!validCases.includes(kind))||(mode==='cancel'&&kind!=='large'))throw fail('FIXED_MODE_REQUIRED')
function cg(name){try{return readFileSync('/sys/fs/cgroup/'+name,'utf8').trim()}catch{return null}}
if(cg('memory.max')!=='402653184'||cg('memory.swap.max')!=='0')throw fail('CGROUP_LIMIT_MISMATCH')
function sample(stage,pid){
 const m=process.memoryUsage();let childRssKiB=null
 if(pid)try{childRssKiB=Number(/^VmRSS:\s+(\d+)\s+kB$/m.exec(readFileSync(`/proc/${pid}/status`,'utf8'))?.[1]??0)||null}catch{}
 const stat={};for(const line of (cg('memory.stat')??'').split('\n')){const match=/^(anon|file|shmem) (\d+)$/.exec(line);if(match)stat[match[1]]=Number(match[2])}
 return {stage,elapsedMs:Math.round(performance.now()-started),parentRss:m.rss,parentHeap:m.heapUsed,parentExternal:m.external,childRssKiB,cgroup:{current:cg('memory.current'),peak:cg('memory.peak'),events:cg('memory.events'),stat}}
}
const started=performance.now()
const base=()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kL9sAAAAASUVORK5CYII=','base64')
function crc32(data){let value=0xffffffff;for(const byte of data){value^=byte;for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0)}return (value^0xffffffff)>>>0}
function fixture(name){
 const png=base()
 if(name==='valid')return png
 if(name==='truncated')return png.subarray(0,16)
 if(name==='corrupt'){const damaged=Buffer.from(png);damaged[12]=0;return damaged}
 if(name==='nonpng')return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"></svg>')
 // Unknown private ancillary chunk before IEND; content is inert zero bytes.
 // The 8 MiB fixture stresses transport, not representative raster complexity.
 const n=8*1024*1024,out=Buffer.alloc(png.length+n+12),at=png.length-12
 if(png.subarray(at+4,at+8).toString()!=='IEND')throw fail('FIXTURE_INVALID')
 png.copy(out,0,0,at);out.writeUInt32BE(n,at);out.write('vpAg',at+4,'ascii')
 out.writeUInt32BE(crc32(out.subarray(at+4,at+8+n)),at+8+n);png.copy(out,at+12+n,at)
 return out
}
async function runMetadata(data){
 const {default:sharp}=await import('sharp')
 if(sharp.versions?.sharp!=='0.35.5')throw fail('SHARP_VERSION_MISMATCH')
 try{const m=await sharp(data).metadata();return {ok:true,format:m.format??null,width:m.width??null,height:m.height??null}}
 catch(error){return {ok:false,name:error instanceof Error?error.name:'Error',code:typeof error?.code==='string'?error.code:null,messageSHA256:sha(String(error?.message??''))}}
}
if(mode==='internal-child'){
 process.once('message',async message=>{
  if(!message||!Buffer.isBuffer(message.data)||message.data.length>32*1024*1024||typeof process.send!=='function')process.exit(2)
  process.send({stage:'metadata-start'})
  try{const result=await runMetadata(message.data);process.send({stage:'result',result},()=>process.disconnect())}
  catch{process.send({stage:'internal-error'},()=>process.disconnect())}
 })
}else{
 const data=fixture(kind)
 if(data.length>32*1024*1024)throw fail('FIXTURE_BUDGET')
 const samples=[sample('before-operation')],input={case:kind,bytes:data.length,sha256:sha(data)}
 if(mode==='direct'){
  const result=await runMetadata(data);samples.push(sample('after-metadata'))
  console.log(JSON.stringify({mode,input,result,samples,note:'fixed synthetic input; non-atomic cgroup samples include fixture and cache; direct mode has no child'}))
 }else{
  let reply,startedChild=false,closed=false,cancelIssued=false,childError,monitor,timeout
  const child=fork(fileURLToPath(import.meta.url),['internal-child'],{execArgv:['--max-old-space-size=192'],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc'],windowsHide:true})
  const finished=new Promise((resolve,reject)=>{
   child.once('error',error=>{childError=error})
   child.on('message',message=>{
    if(message?.stage==='metadata-start'){
     startedChild=true;samples.push(sample('child-started',child.pid))
     if(mode==='cancel'){cancelIssued=child.kill('SIGKILL');samples.push(sample('cancel-issued',child.pid))}
    }else if(message?.stage==='result'&&!reply)reply=message.result
    else if(message?.stage==='internal-error')childError=fail('CHILD_INTERNAL_ERROR')
   })
   child.once('close',(code,signal)=>{closed=true;clearInterval(monitor);clearTimeout(timeout);samples.push(sample('child-close'));resolve({code,signal})})
   timeout=setTimeout(()=>{child.kill('SIGKILL');childError=fail('CHILD_TIMEOUT')},25000)
   monitor=setInterval(()=>{if(child.pid){const memory=Number(cg('memory.current'));if(Number.isFinite(memory)&&402653184-memory<128*1024*1024){childError=fail('MEMORY_PRESSURE');child.kill('SIGKILL')}samples.push(sample('poll',child.pid))}},50)
   child.send({data},error=>{if(error){childError=error;child.kill('SIGKILL')}})
  })
  const osClose=await finished
  const errorCode=childError?.code??(!closed||!startedChild?'CHILD_NOT_CLOSED':mode==='child'&&(!reply||osClose.code!==0)?'CHILD_RESULT_INVALID':mode==='cancel'&&(!cancelIssued||osClose.signal!=='SIGKILL')?'CANCEL_NOT_CONFIRMED':undefined)
  console.log(JSON.stringify({mode,input,status:errorCode?'error':'ok',errorCode,result:mode==='child'?reply:null,cancel:{issued:cancelIssued,resultArrivedBeforeClose:!!reply},osClose,samples,note:'child close observed; cancel starts at notification and may race metadata completion; samples non-atomic; component-only'}))
  if(errorCode)process.exitCode=1
 }
}
