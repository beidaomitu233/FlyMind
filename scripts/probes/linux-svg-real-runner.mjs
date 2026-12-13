// Real compiled HeavyWorkRunner, isolated synthetic SVG, no browser or user data.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {availableHeavyMemory} from '/work/lib/server/heavy-work/resources.js'
import {runHeavyWork,transferSVGProof,readVerifiedSVG} from '/work/lib/server/heavy-work/runner.js'

async function cgroup(name){try{return (await readFile('/sys/fs/cgroup/'+name,'utf8')).trim()}catch{return 'unavailable'}}
const started=performance.now(),availableBefore=await availableHeavyMemory()
const scenario=process.argv[2]??'basic'
if(!['basic','dense','metadata'].includes(scenario))throw Error('expected basic, dense or metadata')
try{
 const nodes=scenario==='dense'?Array.from({length:6000},(_,i)=>`<g><rect x="${i}" y="2" width="20" height="10"/><text font-family="Arial">流程${i}</text></g>`).join(''):''
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><text font-family="Arial">流程 ❤️</text>'+nodes+'</svg>'
 const result=await runHeavyWork('svg-fonts',{svg,fontFile:'/work/resources/fonts/NotoSansCJKsc-Regular.otf'})
 const rendered={svg:result.svg};transferSVGProof(result,rendered)
 if(readVerifiedSVG(rendered)!==result.svg)throw Error('missing worker proof')
 let metadataStatus
 if(scenario==='metadata')try{await runHeavyWork('svg-metadata',{svg:result.svg});metadataStatus='accepted'}catch(error){metadataStatus=error?.code??'unexpected'}
 console.log(JSON.stringify({ok:true,scenario,admissionBypassed:false,browser:false,inputBytes:Buffer.byteLength(svg),svgBytes:Buffer.byteLength(result.svg),sha256:createHash('sha256').update(result.svg).digest('hex'),elapsedMs:performance.now()-started,availableBefore,metadataStatus,memoryMax:await cgroup('memory.max'),swapMax:await cgroup('memory.swap.max'),memoryPeak:await cgroup('memory.peak'),memoryEvents:await cgroup('memory.events')}))
}catch(error){console.log(JSON.stringify({ok:false,scenario,code:error?.code,message:error?.message,admissionBypassed:false,browser:false,availableBefore,memoryMax:await cgroup('memory.max'),swapMax:await cgroup('memory.swap.max'),memoryPeak:await cgroup('memory.peak'),memoryEvents:await cgroup('memory.events')}));process.exitCode=1}
