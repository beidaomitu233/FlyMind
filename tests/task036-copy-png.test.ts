import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NativeExportController,type ExportClient,type ExportTarget,type ExportView} from '../src/drawing/services/native-export-controller'
import type {NativeExportJob} from '../src/drawing/services/native-types'

const target:ExportTarget={dataRootId:'root',diagramId:'a',revision:1,format:'png',options:{background:'transparent',scale:2}}
function job():NativeExportJob{return {id:'job',diagramId:'a',dataRootId:'root',revision:1,status:'succeeded',createdAt:1,updatedAt:1,attempts:1,isCurrentRevision:true,snapshotSha256:'sha',documentCreatedAt:1,documentUpdatedAt:1,options:{background:'transparent',scale:2},files:{png:{filename:'a.png',mediaType:'image/png',bytes:5,sha256:'x',url:'/png'},svg:{filename:'a.svg',mediaType:'image/svg+xml',bytes:1,sha256:'x',url:'/svg'},drawio:{filename:'a.drawio',mediaType:'application/xml',bytes:1,sha256:'x',url:'/drawio'},'project.json':{filename:'a.project.json',mediaType:'application/json',bytes:1,sha256:'x',url:'/project'}}}}
function fixture(){
 const downloads:string[]=[],views:ExportView[]=[],copies:Blob[]=[],createdOptions:unknown[]=[]
 const client:ExportClient={
  exportSource:async()=>({filename:'a.json',mediaType:'application/json',contents:'{}'}),
  createExport:async(_id,input)=>{createdOptions.push(input.options);return job()},
  retryExport:async()=>job(),
  exportJob:async()=>job(),
  exportFile:async()=>new Blob(['image'],{type:'image/png'})
 }
 return {client,downloads,views,copies,createdOptions}
}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}

test('copy PNG writes the exported image bytes to the clipboard without downloading',async()=>{
 const f=fixture()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async blob=>{f.copies.push(blob)})
 await controller.start({...target,delivery:'copy'})
 assert.deepEqual(f.downloads,[])
 assert.equal(f.copies.length,1)
 assert.equal(f.copies[0].type,'image/png')
 assert.equal(await f.copies[0].text(),'image')
 assert.deepEqual(f.createdOptions,[{background:'transparent',scale:2}])
 assert.equal(f.views.at(-1)?.phase,'done')
 assert.match(f.views.at(-1)?.message??'',/已复制 PNG/)
})

test('clipboard rejection falls back to downloading the already rendered PNG',async()=>{
 const f=fixture()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async()=>{throw new Error('denied')})
 await controller.start({...target,delivery:'copy'})
 assert.deepEqual(f.downloads,['a.png'])
 assert.equal(f.copies.length,0)
 assert.equal(f.views.at(-1)?.phase,'done')
 assert.match(f.views.at(-1)?.message??'',/剪贴板写入失败.*改为下载 PNG/)
})

test('missing clipboard support also falls back to downloading the same PNG artifact',async()=>{
 const f=fixture()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request')
 await controller.start({...target,delivery:'copy'})
 assert.deepEqual(f.downloads,['a.png'])
 assert.equal(f.views.at(-1)?.phase,'done')
 assert.match(f.views.at(-1)?.message??'',/剪贴板不可用.*改为下载 PNG/)
})

test('copy reuses the same revision and image-option export cache instead of submitting a divergent job',async()=>{
 const f=fixture()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async blob=>{f.copies.push(blob)})
 await controller.start(target)
 assert.deepEqual(f.downloads,['a.png'])
 await controller.start({...target,delivery:'copy'})
 assert.equal(f.copies.length,1)
 assert.equal(f.createdOptions.length,1)
 assert.deepEqual(f.downloads,['a.png'])
})

test('reset before a late copy response neither writes the clipboard nor falls back to a stale download',async()=>{
 const f=fixture(),file=deferred<Blob>()
 let fileRequested=false
 f.client.exportFile=()=>{fileRequested=true;return file.promise}
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async blob=>{f.copies.push(blob)})
 const started=controller.start({...target,delivery:'copy'})
 for(let i=0;i<20&&!fileRequested;i++)await new Promise(resolve=>setTimeout(resolve,0))
 assert.equal(fileRequested,true)
 controller.reset()
 file.resolve(new Blob(['late'],{type:'image/png'}))
 await started
 assert.equal(f.copies.length,0)
 assert.deepEqual(f.downloads,[])
 assert.equal(f.views.at(-1)?.phase,'idle')
})

test('a failed copy export retried through the existing controller still delivers to the clipboard',async()=>{
 const f=fixture()
 f.client.createExport=async()=>({...job(),status:'failed' as const,error:{code:'RENDER_TIMEOUT',message:'渲染超时'},files:undefined})
 f.client.retryExport=async()=>job()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async blob=>{f.copies.push(blob)})
 await controller.start({...target,delivery:'copy'})
 assert.equal(f.views.at(-1)?.phase,'failed')
 await controller.retry()
 assert.equal(f.copies.length,1)
 assert.deepEqual(f.downloads,[])
 assert.equal(f.views.at(-1)?.phase,'done')
})

test('copy delivery is PNG-only; SVG with the same target shape continues through the download path',async()=>{
 const f=fixture()
 const controller=new NativeExportController(f.client,view=>f.views.push(view),(_blob,name)=>f.downloads.push(name),()=>'request',async blob=>{f.copies.push(blob)})
 await controller.start({...target,format:'svg',delivery:'copy'})
 assert.deepEqual(f.downloads,['a.svg'])
 assert.equal(f.copies.length,0)
})
