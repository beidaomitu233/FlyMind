import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NativeExportController,type ExportClient,type ExportView} from '../src/drawing/services/native-export-controller'
import {NativeApiError,type NativeExportJob} from '../src/drawing/services/native-types'

const target={dataRootId:'root',diagramId:'a',revision:1,format:'png' as const}
function job(status:'queued'|'succeeded'|'failed'='succeeded'):NativeExportJob{return {id:'job',diagramId:'a',dataRootId:'root',revision:1,status,createdAt:1,updatedAt:1,attempts:1,isCurrentRevision:true,snapshotSha256:'sha',documentCreatedAt:1,documentUpdatedAt:1,options:{},...(status==='failed'?{error:{code:'RENDER_TIMEOUT',message:'渲染超时'}}:{}),...(status==='succeeded'?{files:{png:{filename:'a.png',mediaType:'image/png',bytes:1,sha256:'x',url:'/png'},svg:{filename:'a.svg',mediaType:'image/svg+xml',bytes:1,sha256:'x',url:'/svg'},drawio:{filename:'a.drawio',mediaType:'application/xml',bytes:1,sha256:'x',url:'/drawio'},'project.json':{filename:'a.project.json',mediaType:'application/json',bytes:1,sha256:'x',url:'/project'}}}:{} )}}
function fixture(){
 let creates=0,downloads:string[]=[],views:ExportView[]=[]
 const client:ExportClient={exportSource:async()=>({filename:'a.drawio',mediaType:'application/xml',contents:'<xml/>'}),createExport:async()=>{creates++;return job()},retryExport:async()=>job(),exportJob:async()=>job(),exportFile:async()=>new Blob(['image'])}
 const controller=new NativeExportController(client,v=>views.push(v),(_b,n)=>downloads.push(n),()=>`key-${creates}`)
 return {client,controller,downloads,views,get creates(){return creates}}
}
test('source files skip image jobs and image formats reuse one successful revision',async()=>{
 const f=fixture();await f.controller.start({...target,format:'drawio'});assert.equal(f.creates,0);assert.deepEqual(f.downloads,['a.drawio'])
 await f.controller.start(target);await f.controller.start({...target,format:'svg'});assert.equal(f.creates,1);assert.deepEqual(f.downloads,['a.drawio','a.png','a.svg'])
})
test('uncertain submission reuses its request id across a new format and retry',async()=>{
 const f=fixture(),ids:string[]=[];f.client.createExport=async(_id,input)=>{ids.push(input.requestId);if(ids.length===1)throw new NativeApiError('offline',0,'NETWORK_ERROR');return job()}
 await f.controller.start(target);assert.equal(f.views.at(-1)?.phase,'failed');await f.controller.start({...target,format:'svg'});assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);assert.deepEqual(f.downloads,['a.svg'])
})
test('poll and file errors expose retry without resubmitting the job',async()=>{
 const f=fixture();let reads=0,files=0;f.client.createExport=async()=>job('queued');f.client.exportJob=async()=>{if(++reads===1)throw new NativeApiError('offline',0,'NETWORK_ERROR');return job()};f.client.exportFile=async()=>{if(++files===1)throw new NativeApiError('offline',0,'NETWORK_ERROR');return new Blob(['ok'])}
 await f.controller.start(target);assert.equal(f.views.at(-1)?.phase,'failed');await f.controller.retry();assert.equal(f.views.at(-1)?.phase,'failed');await f.controller.retry();assert.deepEqual(f.downloads,['a.png']);assert.equal(reads,2)
})
test('switching diagrams discards late responses and does not download the old diagram',async()=>{
 const f=fixture();let finish!:(value:NativeExportJob)=>void;f.client.createExport=()=>new Promise(resolve=>{finish=resolve});const started=f.controller.start(target);f.controller.reset();finish(job());await started;assert.deepEqual(f.downloads,[]);assert.equal(f.views.at(-1)?.phase,'idle')
})
