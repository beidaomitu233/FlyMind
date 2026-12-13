import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import {DiagramStore} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {NativeImportService} from '../server/application/native-imports'
import {NativeExportService,validateNativeExportOptions} from '../server/application/native-exports'
import {NativeExportWorker} from '../server/exports/worker'
import {NativeExportController,type ExportClient} from '../src/drawing/services/native-export-controller'
import type {NativeExportRenderer} from '../server/exports/types'
import type {NativeExportJob} from '../src/drawing/services/native-types'
import type {DrawingProjectV3} from '../src/drawing/engine/types'
import type {DiagramContent} from '../src/drawing/core/model'
import {nativeIdentity} from '../server/document-record'
import {isNativeCanvasProject} from '../src/drawing/engine/native-canvas'

const content:DiagramContent={schemaVersion:1,id:'task018-export',title:'导出核对',kind:'swimlane',nodes:[{id:'a',kind:'start',label:'开始',laneId:'owner',phaseId:'work'},{id:'b',kind:'end',label:'完成',laneId:'owner',phaseId:'work'}],edges:[{id:'ab',source:'a',target:'b'}],lanes:[{id:'owner',label:'办理人员'}],phases:[{id:'work',label:'办理'}],groups:[]}
async function rendered(project:DrawingProjectV3){return {png:await sharp({create:{width:20,height:12,channels:4,background:'#4266aa'}}).png().toBuffer(),svg:'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="12" viewBox="0 0 20 12"><rect width="20" height="12" fill="#4266aa"/></svg>',width:20,height:12,scale:1,nativeXML:project.rendering.engine.xml,runtime:{drawioVersion:'unit-mock',browserVersion:'unit-mock',fontFamily:'Noto Sans CJK SC',fontSha256:'2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b'},timings:{totalMs:1,browserStartMs:0,loadMs:0,exportMs:1},warnings:[]}}
class Renderer implements NativeExportRenderer {
 calls:DrawingProjectV3[]=[];options:Array<Record<string,unknown>>=[]
 action:(project:DrawingProjectV3)=>ReturnType<NativeExportRenderer['render']>=rendered
 async render(project:DrawingProjectV3,options?:Record<string,unknown>){this.calls.push(structuredClone(project));this.options.push(structuredClone(options??{}));return this.action(project)}
 async close(){}
}
async function setup(){const root=await mkdtemp(join(tmpdir(),'flymind-t018x-')),store=new DiagramStore(root);await store.init();const diagrams=new NativeDiagramService(store,true),record=await diagrams.create({content,requestId:'create-source'});return {root,store,diagrams,record,exports:new NativeExportService(store,true),imports:new NativeImportService(diagrams),identity:diagrams.dataRootId!}}
async function cleanup(root:string){assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-t018x-'));await rm(root,{recursive:true,force:true})}
function count(store:DiagramStore){const db=new Database(store.databasePath,{readonly:true});try{return (db.prepare('SELECT count(*) n FROM diagrams').get() as {n:number}).n}finally{db.close()}}

test('transparent background and scale options validate, persist and reach the renderer unchanged',async()=>{
 assert.deepEqual(validateNativeExportOptions(undefined),{})
 assert.deepEqual(validateNativeExportOptions({background:'transparent'}),{background:'transparent'})
 assert.deepEqual(validateNativeExportOptions({background:'white',scale:2}),{background:'white',scale:2})
 for(const bad of [{background:'blue'},{background:1},{scale:0},{scale:4.5},{scale:Number.NaN}])assert.throws(()=>validateNativeExportOptions(bad),(e:{code:string})=>e.code==='EXPORT_OPTIONS_INVALID')
 const s=await setup(),renderer=new Renderer(),worker=new NativeExportWorker(s.store,renderer)
 try{
  const job=await s.exports.create(content.id,{expectedRevision:1,requestId:'transparent-export',options:{background:'transparent',scale:2}},s.identity)
  assert.deepEqual(job.options,{background:'transparent',scale:2})
  await worker.runOnce()
  const done=await s.exports.get(job.id)
  assert.equal(done.status,'succeeded',JSON.stringify(done.error));assert.deepEqual(done.options,{background:'transparent',scale:2})
  assert.equal(renderer.options.length,1);assert.equal(renderer.options[0].background,'transparent');assert.equal(renderer.options[0].scale,2)
  const manifest=JSON.parse(await readFile(join(s.root,'artifacts',content.id,'r1','exports',job.id,(await s.store.getNativeExport(job.id)).job.leaseToken!,'manifest.json'),'utf8'))
  assert.deepEqual(manifest.options,{background:'transparent',scale:2})
  // The default-export path still means no options at all.
  const plain=await s.exports.create(content.id,{expectedRevision:1,requestId:'plain-export'},s.identity)
  assert.deepEqual(plain.options,{})
 }finally{await worker.close();await cleanup(s.root)}
})

test('manifest, document times and font supply metadata survive the whole export pipeline',async()=>{
 const s=await setup(),renderer=new Renderer(),worker=new NativeExportWorker(s.store,renderer)
 renderer.action=async project=>({...await rendered(project),warnings:['字体 Microsoft YaHei 由固定 Noto Sans CJK SC 兼容替代；源XML/几何未改']})
 try{
  const job=await s.exports.create(content.id,{expectedRevision:1,requestId:'metadata-export'},s.identity)
  await worker.runOnce()
  const done=await s.exports.get(job.id)
  assert.equal(done.status,'succeeded',JSON.stringify(done.error))
  // Document times come from the immutable snapshot, not the export time.
  assert.equal(done.documentCreatedAt,s.record.document.createdAt);assert.equal(done.documentUpdatedAt,s.record.document.updatedAt)
  assert.ok(done.exportedAt!>=s.record.document.updatedAt)
  const internal=(await s.store.getNativeExport(job.id)).job
  const manifest=JSON.parse(await readFile(join(s.root,'artifacts',content.id,'r1','exports',job.id,internal.leaseToken!,'manifest.json'),'utf8'))
  assert.equal(manifest.schemaVersion,1);assert.equal(manifest.exportId,job.id);assert.equal(manifest.diagramId,content.id);assert.equal(manifest.revision,1)
  assert.equal(manifest.documentCreatedAt,s.record.document.createdAt);assert.equal(manifest.documentUpdatedAt,s.record.document.updatedAt)
  assert.equal(manifest.contentHash,(s.record.document as DrawingProjectV3).rendering.engine.contentHash);assert.equal(manifest.snapshotSha256,done.snapshotSha256)
  // Font supply provenance and substitution warnings are part of the durable record.
  assert.equal(manifest.runtime.fontFamily,'Noto Sans CJK SC');assert.match(manifest.runtime.fontSha256,/^[a-f0-9]{64}$/)
  assert.deepEqual(manifest.warnings,['字体 Microsoft YaHei 由固定 Noto Sans CJK SC 兼容替代；源XML/几何未改'])
  // The snapshot view keeps the same times and revision provenance for MCP/manual verification.
  const snapshot=await s.exports.snapshot(job.id)
  assert.equal(snapshot.createdAt,s.record.document.createdAt);assert.equal(snapshot.updatedAt,s.record.document.updatedAt)
  assert.equal(snapshot.revision,1);assert.equal(snapshot.isCurrentRevision,true)
 }finally{await worker.close();await cleanup(s.root)}
})

test('exported project.json and content json re-import as editable diagrams with content intact',async()=>{
 const s=await setup()
 try{
  const projectFile=await s.exports.source(content.id,{expectedRevision:1,format:'project.json'},s.identity)
  assert.equal(projectFile.mediaType,'application/json');assert.match(projectFile.filename,/\.project\.json$/)
  const exported=JSON.parse(projectFile.contents)
  assert.equal(exported.schemaVersion,3);assert.deepEqual(exported.content,s.record.document.content)
  const before=count(s.store)
  const imported=await s.imports.import({format:'project',data:Buffer.from(projectFile.contents).toString('base64'),requestId:'roundtrip-project'},s.identity)
  assert.notEqual(nativeIdentity(imported.document).id,content.id)
  const roundtrip=imported.document as DrawingProjectV3
  assert.deepEqual(roundtrip.content.nodes,s.record.document.content.nodes)
  assert.deepEqual(roundtrip.content.edges,s.record.document.content.edges)
  assert.deepEqual(roundtrip.content.lanes,s.record.document.content.lanes)
  // The re-imported copy is genuinely editable in both content and native canvas planes.
  const patched=await s.diagrams.patchContent(nativeIdentity(imported.document).id,{expectedRevision:1,requestId:'roundtrip-edit',operations:[{op:'update_node',id:'a',changes:{label:'往返后编辑'}}]},s.identity)
  assert.equal(patched.revision,2)
  const saved=await s.diagrams.saveEditor(nativeIdentity(imported.document).id,{xml:imported.document.rendering.engine.xml,expectedRevision:2,requestId:'roundtrip-save'},s.identity)
  assert.equal(saved.revision,3)
  // Content-only export round-trips through the content path too — and because it is the
  // same business source as the project file, it must converge onto the one imported copy
  // instead of creating a second diagram.
  const jsonFile=await s.exports.source(content.id,{expectedRevision:1,format:'json'},s.identity)
  assert.deepEqual(JSON.parse(jsonFile.contents),s.record.document.content)
  const contentImport=await s.imports.import({format:'content',data:Buffer.from(jsonFile.contents).toString('base64'),requestId:'roundtrip-content'},s.identity)
  assert.equal(nativeIdentity(contentImport.document).id,nativeIdentity(imported.document).id,'content and project exports of one diagram are one same-source import')
  assert.deepEqual((contentImport.document as DrawingProjectV3).content.nodes,s.record.document.content.nodes)
  // drawio source export is the byte-identical native XML.
  const drawioFile=await s.exports.source(content.id,{expectedRevision:1,format:'drawio'},s.identity)
  assert.equal(drawioFile.contents,s.record.document.rendering.engine.xml)
  assert.equal(count(s.store),before+1)
 }finally{await cleanup(s.root)}
})

test('controller passes options into job creation and never reuses a differently-rendered cached job',async()=>{
 const creates:Array<{expectedRevision:number;requestId:string;options?:unknown}>=[]
 let downloads:string[]=[]
 const job=(status:'queued'|'succeeded'='succeeded'):NativeExportJob=>({id:'job-'+creates.length,diagramId:'a',dataRootId:'root',revision:1,status,createdAt:1,updatedAt:1,attempts:1,isCurrentRevision:true,snapshotSha256:'sha',documentCreatedAt:1,documentUpdatedAt:1,options:{},files:{png:{filename:'a.png',mediaType:'image/png',bytes:1,sha256:'x',url:'/png'},svg:{filename:'a.svg',mediaType:'image/svg+xml',bytes:1,sha256:'x',url:'/svg'},drawio:{filename:'a.drawio',mediaType:'application/xml',bytes:1,sha256:'x',url:'/drawio'},'project.json':{filename:'a.project.json',mediaType:'application/json',bytes:1,sha256:'x',url:'/project'}}})
 const client:ExportClient={exportSource:async()=>({filename:'a.drawio',mediaType:'application/xml',contents:'<xml/>'}),createExport:async(_id,input)=>{creates.push(structuredClone(input));return job()},retryExport:async()=>job(),exportJob:async()=>job(),exportFile:async()=>new Blob(['image'])}
 const controller=new NativeExportController(client,()=>{},(_b,n)=>downloads.push(n),()=>'key-'+creates.length)
 const target={dataRootId:'root',diagramId:'a',revision:1}
 await controller.start({...target,format:'png',options:{background:'transparent'}})
 assert.equal(creates.length,1);assert.deepEqual(creates[0].options,{background:'transparent'})
 // Same revision and format but a different background is a different rendering: new job, no cache hit.
 await controller.start({...target,format:'png',options:{background:'white'}})
 assert.equal(creates.length,2);assert.deepEqual(creates[1].options,{background:'white'})
 // An identical repeat may reuse the cached success.
 await controller.start({...target,format:'png',options:{background:'transparent'}})
 assert.equal(creates.length,2)
 // No options at all is yet another rendering identity.
 await controller.start({...target,format:'png'})
 assert.equal(creates.length,3);assert.equal(creates[2].options,undefined)
 assert.deepEqual(downloads,['a.png','a.png','a.png','a.png']);downloads=[]
 // Scale participates in the identity as well.
 await controller.start({...target,format:'png',options:{scale:2}})
 assert.equal(creates.length,4);assert.deepEqual(creates[3].options,{scale:2})
})

test('controller keeps uncertain request ids per options identity instead of cross-submitting',async()=>{
 const ids:string[]=[],seen:Array<unknown>=[]
 let offline=true
 const job=():NativeExportJob=>({id:'job',diagramId:'a',dataRootId:'root',revision:1,status:'succeeded',createdAt:1,updatedAt:1,attempts:1,isCurrentRevision:true,snapshotSha256:'sha',documentCreatedAt:1,documentUpdatedAt:1,options:{},files:{png:{filename:'a.png',mediaType:'image/png',bytes:1,sha256:'x',url:'/png'},svg:{filename:'a.svg',mediaType:'image/svg+xml',bytes:1,sha256:'x',url:'/svg'},drawio:{filename:'a.drawio',mediaType:'application/xml',bytes:1,sha256:'x',url:'/drawio'},'project.json':{filename:'a.project.json',mediaType:'application/json',bytes:1,sha256:'x',url:'/project'}}})
 const {NativeApiError}=await import('../src/drawing/services/native-types')
 const client:ExportClient={exportSource:async()=>({filename:'a',mediaType:'application/xml',contents:'x'}),createExport:async(_id,input)=>{ids.push(input.requestId);seen.push(input.options);if(offline)throw new NativeApiError('offline',0,'NETWORK_ERROR');return job()},retryExport:async()=>job(),exportJob:async()=>job(),exportFile:async()=>new Blob(['x'])}
 const controller=new NativeExportController(client,()=>{},()=>{},()=>'fixed-uuid-'+ids.length)
 const target={dataRootId:'root',diagramId:'a',revision:1,format:'png' as const,options:{background:'transparent' as const}}
 await controller.start(target)
 offline=false
 await controller.retry()
 assert.equal(ids.length,2);assert.equal(ids[0],ids[1],'uncertain submission retries keep one request id per options identity')
 assert.deepEqual(seen,[{background:'transparent'},{background:'transparent'}])
})
