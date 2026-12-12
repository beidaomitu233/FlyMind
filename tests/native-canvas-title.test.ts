import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DiagramStore} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {createNativeCanvasProject} from '../src/drawing/engine/native-canvas'

const xml='<mxfile><diagram name="原始页"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="画布内容" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
test('manual canvas title change preserves XML, revisions, workspace fencing and exact retry',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'flymind-canvas-title-'))
 try{
  const store=new DiagramStore(join(directory,'data'));await store.init();const service=new NativeDiagramService(store,true),root=service.dataRootId!
  const project=await createNativeCanvasProject(xml,{id:'canvas-title',title:'原名',createdAt:1000,updatedAt:2000})
  await store.createNativeDrawing(project,null,{requestId:'create-canvas-title',requestHash:'a'.repeat(64),operation:'create',expectedDataRootId:root})
  const request={operations:[{op:'set_title',title:' 新标题 '}],expectedRevision:1,requestId:'rename-canvas'}
  const renamed=await service.patchContent(project.id,request,root)
  assert.equal(renamed.revision,2);assert.ok('mode'in renamed.document);if(!('mode'in renamed.document))throw Error('wrong document mode')
  assert.equal(renamed.document.title,'新标题');assert.equal(renamed.document.rendering.engine.xml,xml);assert.equal(renamed.document.rendering.engine.xmlHash,project.rendering.engine.xmlHash)
  assert.deepEqual(await service.patchContent(project.id,request,root),renamed)
  await assert.rejects(service.patchContent(project.id,{...request,operations:[{op:'set_title',title:'别名'}]},root),(error:any)=>error.code==='IDEMPOTENCY_KEY_REUSED')
  await assert.rejects(service.patchContent(project.id,{...request,requestId:'stale',operations:[{op:'set_title',title:'过期'}]},root),(error:any)=>error.code==='REVISION_CONFLICT')
  await assert.rejects(service.patchContent(project.id,{expectedRevision:2,requestId:'wrong-root',operations:[{op:'set_title',title:'错误'}]},'wrong'),(error:any)=>error.code==='WORKSPACE_MISMATCH')
  for(const [index,operations] of [[{op:'set_title',title:''}],[{op:'set_title',title:'x',extra:true}],[{op:'update_node',id:'a',changes:{label:'x'}}],[{op:'set_title',title:'x'},{op:'set_title',title:'y'}]].entries())await assert.rejects(service.patchContent(project.id,{expectedRevision:2,requestId:'bad-'+index,operations},root))
  const current=await service.getDrawing(project.id);assert.equal(current.revision,2);assert.equal(current.document.rendering.engine.xml,xml)
  assert.deepEqual((await store.getNativeDrawingRevision(project.id,1)).document,project)
 }finally{await rm(directory,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
})
