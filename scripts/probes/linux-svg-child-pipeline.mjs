// Offline Linux component probe. This deliberately bypasses HeavyWorkRunner's
// admission and is not an end-to-end application/browser test.
import {fork} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'

const mode=process.argv[2]
if(!['previous','reuse'].includes(mode))throw Error('expected previous or reuse')
async function cgroup(name){try{return (await readFile('/sys/fs/cgroup/'+name,'utf8')).trim()}catch{return 'unavailable'}}
function child(operation,input){return new Promise((resolve,reject)=>{
 const proc=fork('/work/lib/server/heavy-work/child.js',[],{execArgv:['--max-old-space-size=256'],serialization:'advanced',silent:true})
 let reply,error;proc.stdout?.resume();proc.stderr?.resume()
 proc.on('message',value=>reply=value);proc.once('error',e=>error=e)
 proc.once('close',(code,signal)=>{if(error)reject(error);else if(code!==0||!reply?.ok)reject(Error(`child ${operation} failed: ${code??signal} ${reply?.error?.code??''}`));else resolve(reply.value)})
 proc.send({operation,input},e=>{if(e)error=e})
})}
const started=performance.now()
try{
 const source='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><text font-family="Arial">流程 ❤️</text></svg>'
 const packaged=await child('svg-fonts',{svg:source,fontFile:'/work/resources/fonts/NotoSansCJKsc-Regular.otf'})
 if(mode==='previous')await child('svg-metadata',{svg:packaged.svg})
 else if(packaged.metadataValid!==true)throw Error('packaged SVG not verified')
 console.log(JSON.stringify({mode,ok:true,childProcesses:mode==='previous'?2:1,svgBytes:Buffer.byteLength(packaged.svg),sha256:createHash('sha256').update(packaged.svg).digest('hex'),elapsedMs:performance.now()-started,parentMaxRSSKiB:process.resourceUsage().maxRSS,memoryMax:await cgroup('memory.max'),swapMax:await cgroup('memory.swap.max'),memoryPeak:await cgroup('memory.peak'),memoryEvents:await cgroup('memory.events'),admissionBypassed:true,browser:false}))
}catch(error){console.log(JSON.stringify({mode,ok:false,error:error instanceof Error?error.message:String(error),memoryPeak:await cgroup('memory.peak'),memoryEvents:await cgroup('memory.events')}));process.exitCode=1}
