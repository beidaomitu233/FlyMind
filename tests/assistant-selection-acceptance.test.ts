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

test('assistant selection is enforced before writing or disclosing a stale target',async t=>{
 const data=await mkdtemp(join(tmpdir(),'flymind-selection-'))
 const store=new DiagramStore(data)
 let calls=0,operations:unknown[]=[]
 const model=createServer(async(req,res)=>{
  req.resume()
  calls++
  const content=JSON.stringify({summary:'仅修改选区',operations})
  res.setHeader('content-type','application/json')
  res.end(JSON.stringify({choices:[{message:{content}}]}))
 })
 const keys=['FLYMIND_AI_BASE_URL','FLYMIND_AI_MODEL','FLYMIND_AI_API_KEY']
 const original=keys.map(key=>process.env[key])
 t.after(async()=>{
  keys.forEach((key,i)=>{if(original[i]===undefined)delete process.env[key];else process.env[key]=original[i]})
  model.closeAllConnections()
  await new Promise<void>(ok=>model.close(()=>ok()))
  await rm(data,{recursive:true,force:true,maxRetries:5})
 })
 await new Promise<void>(ok=>model.listen(0,'127.0.0.1',ok))
 const addr=model.address()
 assert.ok(addr&&typeof addr==='object')
 Object.assign(process.env,{FLYMIND_AI_BASE_URL:'http://127.0.0.1:'+addr.port,FLYMIND_AI_MODEL:'fixture',FLYMIND_AI_API_KEY:'fixture-selection-key'})
 await store.init()
 const service=new NativeDiagramService(store,true),ai=new AssistantService(service)
 for(const kind of ['flowchart','mindmap','swimlane','architecture','technical','dataflow'] as const){
  await t.test(kind,async suite=>{
   const content=businessContent(kind,'isolated-'+kind)
   if(kind==='mindmap')content.nodes.push({id:'leaf',kind:'topic',label:'提交回执',parentId:'deliver'})
   const record=await service.createAI({content,requestId:'create-'+kind,taskName:'工作台验收'},service.dataRootId!)
   const id=record.document.content.id
   const preview=(selection:string[])=>ai.preview({id,expectedRevision:record.revision,kind,prompt:'只修改选中节点',selection})
   const rename=(id:string,label:string)=>({op:'update_node',id,changes:{label}})
   await suite.test('selected node edit',async()=>{
    operations=[rename('task','审核资料')]
    const accepted=await preview(['task'])
    assert.equal(accepted.content.nodes.find(n=>n.id==='task')?.label,'审核资料')
   })
   await suite.test('stale selection must not contact the provider',async()=>{
    const count=calls
    operations=[rename('task','审核资料')]
    await assert.rejects(preview(['missing']),{status:400})
    assert.equal(calls,count)
   })
   await suite.test('unselected object survives both attempts',async()=>{
    const count=calls
    operations=[rename(content.nodes[0].id,'处理申请')]
    await assert.rejects(preview(['task']),{code:'ASSISTANT_PROPOSAL_INVALID'})
    assert.equal(calls,count+2)
   })
   if(kind==='mindmap'){
    await suite.test('multilevel branch attached to selection',async()=>{
     operations=[
      {op:'add_node',node:{id:'sub',kind:'topic',label:'客户信息',parentId:'task'}},
      {op:'add_node',node:{id:'sub2',kind:'topic',label:'联系方式',parentId:'sub'}}
     ]
     const result=await preview(['task'])
     assert.equal(result.content.nodes.find(n=>n.id==='sub2')?.parentId,'sub')
     assert.equal(result.content.nodes.find(n=>n.id==='sub')?.parentId,'task')
    })
    await suite.test('branch on unrelated topic',async()=>{
     operations=[{op:'add_node',node:{id:'sub',kind:'topic',label:'通知客户',parentId:'deliver'}}]
     await assert.rejects(preview(['task']),{code:'ASSISTANT_PROPOSAL_INVALID'})
    })
    await suite.test('removing a parent cannot silently cascade to an unselected child',async()=>{
     operations=[{op:'remove_node',id:'deliver'}]
     await assert.rejects(preview(['deliver']),{code:'ASSISTANT_PROPOSAL_INVALID'})
    })
    await suite.test('selected parent and child may be removed together',async()=>{
     operations=[{op:'remove_node',id:'leaf'},{op:'remove_node',id:'deliver'}]
     const result=await preview(['deliver','leaf'])
     assert.equal(result.content.nodes.some(n=>n.id==='deliver'||n.id==='leaf'),false)
     assert.ok(result.content.nodes.some(n=>n.id==='root'&&n.label==='申请受理'))
    })
    await suite.test('unchanged reply',async()=>{
     operations=[rename('task','核对资料')]
     await assert.rejects(preview(['task']),{code:'ASSISTANT_PROPOSAL_INVALID'})
    })
    await suite.test('explicit whole diagram edit',async()=>{
     operations=[rename('deliver','交付验收结果')]
     assert.equal((await preview([])).content.nodes.find(n=>n.id==='deliver')?.label,'交付验收结果')
    })
   }
   if(kind==='flowchart'){
    await suite.test('step inserted on outgoing path retains original destination',async()=>{
     operations=[
      {op:'add_node',node:{id:'review',kind:'task',label:'主管复核'}},
      {op:'update_edge',id:'b',changes:{target:'review'}},
      {op:'add_edge',edge:{id:'final',source:'review',target:'end'}}
     ]
     const result=await preview(['task'])
     assert.equal(result.content.edges.find(e=>e.id==='b')?.target,'review')
     assert.equal(result.content.edges.find(e=>e.id==='final')?.target,'end')
    })
    await suite.test('step inserted by replacing outgoing edge retains original destination',async()=>{
     operations=[
      {op:'remove_edge',id:'b'},
      {op:'add_node',node:{id:'review',kind:'task',label:'主管复核'}},
      {op:'add_edge',edge:{id:'b1',source:'task',target:'review'}},
      {op:'add_edge',edge:{id:'b2',source:'review',target:'end'}}
     ]
     const result=await preview(['task'])
     assert.equal(result.content.edges.find(e=>e.id==='b1')?.target,'review')
     assert.equal(result.content.edges.find(e=>e.id==='b2')?.target,'end')
    })
    await suite.test('selected edge label',async()=>{
     operations=[{op:'update_edge',id:'b',changes:{label:'核验通过'}}]
     assert.equal((await preview(['b'])).content.edges.find(e=>e.id==='b')?.label,'核验通过')
    })
   }
   if(kind==='architecture'){
    await suite.test('selected module removal may remove incident relations',async()=>{
     operations=[{op:'remove_node',id:'task'}]
     const result=await preview(['task'])
     assert.equal(result.content.nodes.some(n=>n.id==='task'),false)
     assert.ok(result.content.nodes.some(n=>n.id==='entry'))
     assert.equal(result.content.edges.length,0)
    })
   }
   const current=await service.get(id)
   assert.equal(current.revision,record.revision)
   assert.deepEqual(current.document.content,record.document.content)
  })
 }
})
