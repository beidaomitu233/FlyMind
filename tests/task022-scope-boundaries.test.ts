import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DiagramStore} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {AssistantService} from '../server/application/assistant'
import {businessContent} from './fixtures/native-business'
import type {DiagramContent,DiagramKind} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'

test('assistant preview enforces multi-selection scope boundaries without persistence',async t=>{
 const data=await mkdtemp(join(tmpdir(),'flymind-scope-'))
 const store=new DiagramStore(data)
 const outputs:unknown[]=[]
 let calls=0
 const model=createServer((req,res)=>{
  req.resume()
  calls++
  const value=outputs.shift()??{summary:'未编排响应',operations:[{op:'set_title',title:'未编排响应'}]}
  res.setHeader('content-type','application/json')
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}))
 })
 const keys=['FLYMIND_AI_BASE_URL','FLYMIND_AI_MODEL','FLYMIND_AI_API_KEY']
 const original=keys.map(key=>process.env[key])
 t.after(async()=>{
  keys.forEach((key,index)=>{if(original[index]===undefined)delete process.env[key];else process.env[key]=original[index]})
  const stopped=new Promise<void>(ok=>model.close(()=>ok()))
  model.closeAllConnections()
  await stopped
  await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 })
 await new Promise<void>(ok=>model.listen(0,'127.0.0.1',ok))
 const address=model.address()
 assert.ok(address&&typeof address==='object')
 Object.assign(process.env,{FLYMIND_AI_BASE_URL:'http://127.0.0.1:'+address.port,FLYMIND_AI_MODEL:'fixture',FLYMIND_AI_API_KEY:'fixture-scope-key'})
 await store.init()
 const service=new NativeDiagramService(store,true),assistant=new AssistantService(service),identity=service.dataRootId!
 const create=async(kind:DiagramKind,suffix:string)=>{
  const content=businessContent(kind,'scope-'+suffix)
  const record=await service.createAI({content,requestId:'scope-create-'+suffix,taskName:'选区边界'},identity)
  return {id:record.document.content.id,kind,revision:record.revision,content:structuredClone(record.document.content)}
 }
 const flow=await create('flowchart','flow'),mind=await create('mindmap','mind'),diagramCount=(await service.list()).length
 const preview=(diagram:{id:string;kind:DiagramKind;revision:number},selection:string[])=>assistant.preview({prompt:'调整选区内容',kind:diagram.kind,id:diagram.id,expectedRevision:diagram.revision,selection})
 const node=(content:DiagramContent,id:string)=>{const value=content.nodes.find(item=>item.id===id);assert.ok(value);return value}
 const edge=(content:DiagramContent,id:string)=>{const value=content.edges.find(item=>item.id===id);assert.ok(value);return value}
 const proposal=(operations:DiagramOperation[],summary='调整选区')=>({summary,operations})
 const queue=(...values:unknown[])=>outputs.splice(0,outputs.length,...values)
 const unchanged=async(diagram:{id:string;revision:number;content:DiagramContent})=>{
  const current=await service.get(diagram.id)
  assert.equal(current.revision,diagram.revision)
  assert.deepEqual(current.document.content,diagram.content)
  assert.equal((await service.list()).length,diagramCount)
 }
 const invalid=(error:unknown)=>(error as {code?:unknown})?.code==='ASSISTANT_PROPOSAL_INVALID'

 await t.test('multi-selection permits a shared in-scope node and edge edit',async()=>{
  const before=calls
  const operations:DiagramOperation[]=[
   {op:'update_node',id:'task',changes:{label:'核验申请资料'}},
   {op:'update_edge',id:'b',changes:{label:'核验通过'}}
  ]
  queue(proposal(operations),proposal(operations))
  const result=await preview(flow,['task','b'])
  assert.equal(calls,before+1)
  assert.equal(result.operations?.length,2)
  assert.equal(node(result.content,'task').label,'核验申请资料')
  assert.equal(edge(result.content,'b').label,'核验通过')
  assert.equal(node(result.content,'start').label,'接收申请')
  assert.equal(node(result.content,'end').label,'完成受理')
  assert.deepEqual(edge(result.content,'a'),edge(flow.content,'a'))
  await unchanged(flow)
 })

 await t.test('mixed selected and unselected edits are retried, then the corrected selected nodes pass',async()=>{
  const before=calls
  const corrected:DiagramOperation[]=[
   {op:'update_node',id:'task',changes:{label:'复核申请资料'}},
   {op:'update_node',id:'end',changes:{label:'通知办理结果'}}
  ]
  queue(
   proposal([
    {op:'update_node',id:'task',changes:{label:'复核申请资料'}},
    {op:'update_node',id:'start',changes:{label:'越界入口'}}
   ],'混改'),
   proposal(corrected,'仅改选中节点')
  )
  const result=await preview(flow,['task','end'])
  assert.equal(calls,before+2)
  assert.equal(node(result.content,'task').label,'复核申请资料')
  assert.equal(node(result.content,'end').label,'通知办理结果')
  assert.equal(node(result.content,'start').label,'接收申请')
  assert.deepEqual(edge(result.content,'a'),edge(flow.content,'a'))
  assert.deepEqual(edge(result.content,'b'),edge(flow.content,'b'))
  await unchanged(flow)
 })

 await t.test('two out-of-scope attempts fail after exactly two model calls',async()=>{
  const before=calls
  queue(
   proposal([{op:'update_node',id:'start',changes:{label:'越界入口'}}],'第一次越界'),
   proposal([{op:'update_edge',id:'a',changes:{label:'越界流转'}}],'第二次越界')
  )
  await assert.rejects(preview(flow,['task','b']),invalid)
  assert.equal(calls,before+2)
  await unchanged(flow)
 })

 await t.test('a valid selected edit cannot smuggle an unrelated mindmap branch',async()=>{
  const before=calls
  const operations:DiagramOperation[]=[
   {op:'update_node',id:'task',changes:{label:'补充核对要点'}},
   {op:'add_node',node:{id:'outside',kind:'topic',label:'通知客户',parentId:'deliver'}}
  ]
  queue(proposal(operations,'夹带分支'),proposal(operations,'仍夹带分支'))
  await assert.rejects(preview(mind,['task']),invalid)
  assert.equal(calls,before+2)
  await unchanged(mind)
 })

 await t.test('a valid selected edit cannot smuggle a diagram title change',async()=>{
  const before=calls
  const operations:DiagramOperation[]=[
   {op:'update_node',id:'task',changes:{label:'完善核对资料'}},
   {op:'set_title',title:'越界标题'}
  ]
  queue(proposal(operations,'夹带图名'),proposal(operations,'仍夹带图名'))
  await assert.rejects(preview(mind,['task']),invalid)
  assert.equal(calls,before+2)
  await unchanged(mind)
 })

 await t.test('empty selection explicitly permits whole-diagram edits',async()=>{
  const before=calls
  const operations:DiagramOperation[]=[
   {op:'update_node',id:'root',changes:{label:'受理工作'}},
   {op:'update_node',id:'deliver',changes:{label:'交付结果'}},
   {op:'set_title',title:'申请受理脑图'}
  ]
  queue(proposal(operations,'整图调整'),proposal(operations,'整图调整'))
  const result=await preview(mind,[])
  assert.equal(calls,before+1)
  assert.equal(result.operations?.length,3)
  assert.equal(result.content.title,'申请受理脑图')
  assert.equal(node(result.content,'root').label,'受理工作')
  assert.equal(node(result.content,'deliver').label,'交付结果')
  assert.equal(node(result.content,'task').label,'核对资料')
  await unchanged(mind)
 })
})
