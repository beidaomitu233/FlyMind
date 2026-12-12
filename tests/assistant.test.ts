import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {DiagramStore} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {AssistantService,assistantDrawingRules} from '../server/application/assistant'
import {drawingStandard} from '../server/drawing-guide'
import {projectDrawio} from '../src/drawing/engine/drawio'
import {businessContent} from './fixtures/native-business'

test('assistant proposals are bounded, validated, revision-fenced and never save before confirmation',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flymind-assistant-')),old={...process.env},store=new DiagramStore(root)
 let output:unknown={summary:'创建脑图',content:businessContent('mindmap')},modelCalls=0,authorization='',outputs:unknown[]=[],delays:number[]=[],requests:any[]=[]
 const model=createServer(async(req,res)=>{modelCalls++;authorization=String(req.headers.authorization);let raw='';for await(const chunk of req)raw+=chunk;requests.push(JSON.parse(raw));const value=outputs.length?outputs.shift():output,delay=delays.shift()??0;if(delay)await new Promise(ok=>setTimeout(ok,delay));res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}))})
 await new Promise<void>(ok=>model.listen(0,'127.0.0.1',ok));const port=(model.address() as {port:number}).port
 try{
  process.env.FLYMIND_AI_BASE_URL=`http://127.0.0.1:${port}/v1`;process.env.FLYMIND_AI_MODEL='fixture';process.env.FLYMIND_AI_API_KEY='fixture-secret'
  await store.init();const service=new NativeDiagramService(store,true),assistant=new AssistantService(service),identity=service.dataRootId!,before=(await service.list()).length
  assert.equal(assistant.status().enabled,true)
  const proposal=await assistant.preview({prompt:'整理申请',kind:'mindmap'});assert.equal((await service.list()).length,before);assert.equal(proposal.content.kind,'mindmap');assert.equal((await projectDrawio(proposal.xml)).content.id,proposal.content.id);assert.equal(authorization,'Bearer fixture-secret');assert.ok(!JSON.stringify(proposal).includes('fixture-secret'));assert.match(requests.at(-1).messages[0].content,/mindmap 思维导图/);assert.match(requests.at(-1).messages[0].content,/增量修改的执行要求/);assert.doesNotMatch(requests.at(-1).messages[0].content,/\| flowchart 流程图/)
  const created=await service.createAI({content:proposal.content,requestId:'create',taskName:'申请'},identity);assert.equal(created.revision,1)
  output={summary:'修改主题',operations:[{op:'update_node',id:'task',changes:{label:'审核材料'}}]}
  const preview=await assistant.preview({prompt:'修改主题',kind:'mindmap',id:proposal.content.id,expectedRevision:1,selection:['task']});assert.equal((await service.get(proposal.content.id)).revision,1);assert.equal(preview.content.nodes[1].label,'审核材料');assert.equal((await projectDrawio(preview.xml,proposal.content)).content.nodes[1].label,'审核材料')
  const saved=await service.patchAI(proposal.content.id,{operations:preview.operations,expectedRevision:1,requestId:'patch'},identity);assert.equal(saved.revision,2);assert.equal(saved.document.content.nodes[1].label,'审核材料')
  const calls=modelCalls;await assert.rejects(assistant.preview({prompt:'旧版本',kind:'mindmap',id:proposal.content.id,expectedRevision:1}),(e:any)=>e.code==='REVISION_CONFLICT');assert.equal(modelCalls,calls)
  output={summary:'无效',operations:[{op:'remove_node',id:'missing'}]};await assert.rejects(assistant.preview({prompt:'修改',kind:'mindmap',id:proposal.content.id,expectedRevision:2}));assert.equal((await service.get(proposal.content.id)).revision,2)
  const invalid=businessContent('mindmap');invalid.nodes[1].label='PRIVATE_DRAFT_'+ '长'.repeat(40);outputs=[{summary:'失败稿',content:invalid},{summary:'已修正',content:businessContent('mindmap')}];let start=modelCalls
  const repaired=await assistant.preview({prompt:'生成',kind:'mindmap'});assert.equal(repaired.summary,'已修正');assert.equal(modelCalls-start,2);const feedback=requests.at(-1).messages.at(-1).content;assert.match(feedback,/long_label/);assert.doesNotMatch(feedback,/PRIVATE_DRAFT_|fixture-secret/);assert.equal((await service.list()).length,before+1)
  output={summary:'错误',content:{...businessContent('mindmap'),SECRET_UNKNOWN:'private'}};start=modelCalls
  await assert.rejects(assistant.preview({prompt:'生成',kind:'mindmap'}),(e:any)=>e.code==='ASSISTANT_PROPOSAL_INVALID'&&/两次/.test(e.message)&&!e.message.includes('SECRET_UNKNOWN'));assert.equal(modelCalls-start,2)
  output={summary:'并发',content:businessContent('mindmap')};delays=[250,250,250,250];const concurrent=Array.from({length:4},()=>assistant.preview({prompt:'并发',kind:'mindmap'}))
  await assert.rejects(assistant.preview({prompt:'并发',kind:'mindmap'}),(e:any)=>e.code==='ASSISTANT_BUSY');assert.equal((await Promise.all(concurrent)).length,4)
  outputs=[{summary:'错误',content:{...businessContent('mindmap'),bad:'bad'}},{summary:'错误',content:{...businessContent('mindmap'),bad:'bad'}}];delays=[200,500];start=modelCalls
  await assert.rejects(new AssistantService(service,400).preview({prompt:'生成',kind:'mindmap'}),(e:any)=>e.code==='ASSISTANT_TIMEOUT');assert.equal(modelCalls-start,2)
  output={summary:'fixture-secret',content:businessContent('mindmap')};start=modelCalls;await assert.rejects(assistant.preview({prompt:'创建',kind:'mindmap'}),(e:any)=>e.code==='ASSISTANT_PROVIDER_ERROR'&&!e.message.includes('fixture-secret'));assert.equal(modelCalls-start,1)
  process.env.FLYMIND_AI_BASE_URL='http://example.com/v1';assert.equal(assistant.status().enabled,false);await assert.rejects(assistant.preview({prompt:'创建',kind:'mindmap'}),(e:any)=>e.code==='ASSISTANT_DISABLED')
 }finally{for(const k of ['FLYMIND_AI_BASE_URL','FLYMIND_AI_MODEL','FLYMIND_AI_API_KEY']){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]}const stopped=new Promise<void>(ok=>model.close(()=>ok()));model.closeAllConnections();await stopped;assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-assistant-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
})

test('assistant selects the current MCP content standard for each diagram kind',async()=>{
 const standard=await drawingStandard(),kinds=['swimlane','flowchart','architecture','mindmap','dataflow','technical'] as const
 for(const kind of kinds){const rules=assistantDrawingRules(standard,kind);assert.match(rules,new RegExp(`\\| ${kind} `));for(const other of kinds.filter(k=>k!==kind))assert.doesNotMatch(rules,new RegExp(`\\| ${other} `));assert.match(rules,/增量修改的执行要求/);assert.match(rules,/文字预算/)}
 assert.match(assistantDrawingRules(standard,'technical'),/技术图标与人工编辑/);assert.doesNotMatch(assistantDrawingRules(standard,'mindmap'),/技术图标与人工编辑/)
})
