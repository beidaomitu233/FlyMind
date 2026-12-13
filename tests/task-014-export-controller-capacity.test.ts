import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NativeExportController,EXPORT_SUCCESS_CACHE_LIMIT,EXPORT_UNCERTAIN_REQUEST_LIMIT,type ExportClient,type ExportView} from '../src/drawing/services/native-export-controller'
import {NativeApiError,type NativeExportJob} from '../src/drawing/services/native-types'

function jobFor(id:string,revision:number,status:'succeeded'|'failed'='succeeded'):NativeExportJob{
 return {id,diagramId:'diagram-a',dataRootId:'root',revision,status,createdAt:1,updatedAt:1,attempts:1,isCurrentRevision:true,snapshotSha256:'sha',documentCreatedAt:1,documentUpdatedAt:1,options:{},...(status==='succeeded'?{files:{png:{filename:'a.png',mediaType:'image/png',bytes:1,sha256:'x',url:'/png'},svg:{filename:'a.svg',mediaType:'image/svg+xml',bytes:1,sha256:'x',url:'/svg'},drawio:{filename:'a.drawio',mediaType:'application/xml',bytes:1,sha256:'x',url:'/drawio'},'project.json':{filename:'a.project.json',mediaType:'application/json',bytes:1,sha256:'x',url:'/project'}}}:{error:{code:'EXPORT_FAILED',message:'failed'}})}
}
function fixture(){
 let creates=0,uuids=0
 const views:ExportView[]=[]
 const client:ExportClient={
  exportSource:async()=>({filename:'a.drawio',mediaType:'application/xml',contents:'<xml/>'}),
  createExport:async(_id,input)=>{creates++;return jobFor('job-'+input.expectedRevision,input.expectedRevision)},
  retryExport:async()=>jobFor('retry',1),
  exportJob:async id=>jobFor(id,1),
  exportFile:async()=>new Blob(['image'])
 }
 const controller=new NativeExportController(client,view=>views.push(view),()=>{},()=>`request-${++uuids}`)
 return {client,controller,views,get creates(){return creates}}
}

test('successful image export job cache is bounded and evicts only the oldest revision',async()=>{
 const f=fixture()
 for(let revision=1;revision<=EXPORT_SUCCESS_CACHE_LIMIT+1;revision++)await f.controller.start({dataRootId:'root',diagramId:'diagram-a',revision,format:'png'})
 assert.equal(f.creates,EXPORT_SUCCESS_CACHE_LIMIT+1)
 assert.equal((f.controller as any).cache.size,EXPORT_SUCCESS_CACHE_LIMIT)
 await f.controller.start({dataRootId:'root',diagramId:'diagram-a',revision:1,format:'png'})
 assert.equal(f.creates,EXPORT_SUCCESS_CACHE_LIMIT+2,'the evicted oldest revision must be regenerated rather than reused unsafely')
 await f.controller.start({dataRootId:'root',diagramId:'diagram-a',revision:3,format:'svg'})
 assert.equal(f.creates,EXPORT_SUCCESS_CACHE_LIMIT+2,'a retained cached job is still reused across image formats')
 assert.ok((f.controller as any).cache.size<=EXPORT_SUCCESS_CACHE_LIMIT)
})

test('uncertain export submission retention has an explicit client-side backlog bound',async()=>{
 const f=fixture()
 f.client.createExport=async()=>{throw new NativeApiError('offline',0,'NETWORK_ERROR')}
 for(let revision=1;revision<=EXPORT_UNCERTAIN_REQUEST_LIMIT;revision++)await f.controller.start({dataRootId:'root',diagramId:'diagram-a',revision,format:'png'})
 assert.equal((f.controller as any).requests.size,EXPORT_UNCERTAIN_REQUEST_LIMIT)
 await f.controller.start({dataRootId:'root',diagramId:'diagram-a',revision:EXPORT_UNCERTAIN_REQUEST_LIMIT+1,format:'png'})
 assert.equal((f.controller as any).requests.size,EXPORT_UNCERTAIN_REQUEST_LIMIT)
 assert.equal(f.views.at(-1)?.phase,'failed')
 assert.match(f.views.at(-1)?.message??'',/过多导出提交结果未确认/)
})
