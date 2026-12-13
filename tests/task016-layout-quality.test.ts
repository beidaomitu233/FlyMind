// TASK-016 排版质量几何验收：固定样本矩阵的编译期门禁、文字裁切测量、
// 局部改字一致性、锁定拒绝与细长图警告。全部机器可判定，不替代人工视觉验收。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {parseNative,serialize,attr,children,cellText} from '../src/drawing/engine/drawio/xml'
import {mainEntry,mainEntries,businessType,cellSignature,box} from '../src/drawing/engine/drawio/state'
import {inspectNativeLayout,measureTextOverflow} from '../src/drawing/engine/drawio/routing'
import {assertNoWorseLocalLayout} from '../src/drawing/engine/drawio/local-layout'
import {TASK016_SCENARIOS} from './fixtures/task016-layout/scenarios'
import type {DiagramContent} from '../src/drawing/core/model'

const compile=async(content:DiagramContent)=>compileDrawio(content,{preferences:content.kind==='swimlane'||content.kind==='flowchart'?{}:{}})

test('TASK-016 matrix: every fixed sample compiles with zero machine layout errors, clipped text, or escaped fields',async()=>{
 assert.equal(TASK016_SCENARIOS.length,30)
 for(const scenario of TASK016_SCENARIOS){
  const content=scenario.build()
  const engine=await compile(content)
  const n=parseNative(engine.xml)
  const issues=inspectNativeLayout(n)
  assert.deepEqual(issues,[],`${scenario.name} inspectNativeLayout: ${JSON.stringify(issues.slice(0,4))}`)
  // 标签/卡片文字不裁切：与编译门禁同一共享预算（text-fit 1.45em 行高）。
  const overflows=[]
  for(const cell of n.cells.values()){
   if(attr(cell.cell,'vertex')!=='1')continue
   const fit=measureTextOverflow(cell)
   if(fit&&fit.deficitHeight>1)overflows.push({id:cell.id,deficit:fit.deficitHeight})
  }
  assert.deepEqual(overflows,[],`${scenario.name} clipped text: ${JSON.stringify(overflows.slice(0,4))}`)
  // 受控字段（title/body/item/badge）必须留在宿主节点边界内；边标签是相对几何不在此列。
  const escapes=[]
  for(const cell of n.cells.values()){
   const parent=attr(cell.cell,'parent');if(!parent||parent==='1')continue
   const owner=n.cells.get(parent)
   if(!owner||businessType(owner)!=='node'||!attr(cell.object,'fmRole')||attr(cell.object,'fmRole')==='main')continue
   const cb=box(cell),ob=box(owner)
   if(cb.x<-1||cb.y<-1||cb.x+cb.width>ob.width+1||cb.y+cb.height>ob.height+1)escapes.push(cell.id)
  }
  assert.deepEqual(escapes,[],`${scenario.name} escaped fields: ${escapes.slice(0,4).join(',')}`)
  // 投影回读必须保持内容一致（编译产物可无损还原业务内容）。
  const projected=await projectDrawio(engine.xml)
  assert.equal(projected.contentHash,engine.contentHash,`${scenario.name} roundtrip content hash`)
 }
})

test('TASK-016 matrix: aspect-ratio overextension is a non-blocking warning, never a compile failure',async()=>{
 // 极长纵链超过 1800px 且宽高比超过 3.2：仍须编译成功，仅以警告形式暴露。
 const content=TASK016_SCENARIOS.find(s=>s.name==='flowLongText')!.build()
 content.id='t16-aspect-probe';content.title='细长纵向链警告'
 const chain=14
 content.nodes=Array.from({length:chain},(_,i)=>({id:'chain-'+i,kind:'task' as const,label:'环节'+(i+1)}))
 content.edges=Array.from({length:chain-1},(_,i)=>({id:'link-'+i,source:'chain-'+i,target:'chain-'+(i+1),label:'步'+(i+1)}))
 content.groups=[]
 const engine=await compile(content)
 const n=parseNative(engine.xml)
 assert.deepEqual(inspectNativeLayout(n).filter(i=>i.code!=='UNREADABLE_ASPECT_RATIO'),[],'非宽高比错误仍为零')
 const warnings=inspectNativeLayout(n,true).filter(i=>i.code==='UNREADABLE_ASPECT_RATIO')
 assert.ok(warnings.length>=1,'细长纵向图必须以 UNREADABLE_ASPECT_RATIO 警告暴露')
})

for(const scenario of TASK016_SCENARIOS.filter(s=>['flowLongText','swimReturnLine','archLongText','techReturnLine','mindDeep','dataDense'].includes(s.name))){
 test(`TASK-016 ${scenario.name}: local text patch keeps unrelated cell signatures and never worsens layout`,async()=>{
  const content=scenario.build()
  const engine=await compile(content)
  const project=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
  // 泳道同格兄弟在网格重排下必然联动（宿主交叉格同步行高），那不是无关对象；
  // 目标节点选择无同格兄弟者，对其余节点的签名约束保持严格。
  const mates=(node:(typeof content.nodes)[number])=>content.nodes.some(x=>x.id!==node.id&&x.kind!=='note'&&(x.laneId??'')===(node.laneId??'')&&(x.phaseId??'')===(node.phaseId??'')&&(x.groupId??'')===(node.groupId??''))
  const linked=content.nodes.filter(n=>n.kind!=='note'&&content.edges.some(e=>e.source===n.id||e.target===n.id))
  const target=linked.find(n=>content.kind!=='swimlane'||!mates(n))??linked[0]??content.nodes[0]
  const before=parseNative(project.rendering.engine.xml)
  const signatures=new Map(content.nodes.filter(n=>n.id!==target.id).map(n=>[n.id,cellSignature(mainEntry(before,'node',n.id))]))
  const patched=await patchDrawio(project,[{op:'update_node',id:target.id,changes:{label:target.label+'（复核调整）'}}])
  const after=parseNative(patched.xml)
  // 非目标节点 cell 签名完全一致：局部改字不得移动或重排无关对象。
  for(const [id,signature]of signatures)assert.equal(cellSignature(mainEntry(after,'node',id)),signature,`${scenario.name} unrelated node ${id} changed`)
  assertNoWorseLocalLayout(before,after)
  assert.deepEqual(inspectNativeLayout(after),[],`${scenario.name} post-patch inspect: ${JSON.stringify(inspectNativeLayout(after).slice(0,3))}`)
 })
}

test('TASK-016 locked objects reject patches atomically with the source XML unchanged',async()=>{
 for(const scenario of TASK016_SCENARIOS.filter(s=>['flowLocked','archLocked','techLocked'].includes(s.name))){
  const content=scenario.build()
  const engine=await compile(content)
  const project=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
  const n=parseNative(project.rendering.engine.xml)
  // 人工锁定一个已有节点：之后对它的任何 patch 必须整体拒绝且源 XML 不变。
  const victim=content.nodes.find(n=>n.kind!=='note')!
  const entry=mainEntry(n,'node',victim.id)
  entry.cell.setAttribute('style',attr(entry.cell,'style')+';locked=1;')
  project.rendering.engine={...project.rendering.engine,xml:serialize(n.document)}
  const source=project.rendering.engine.xml
  await assert.rejects(patchDrawio(project,[{op:'update_node',id:victim.id,changes:{label:'篡改'}}]),/LOCKED_OBJECT/,scenario.name)
  assert.equal(project.rendering.engine.xml,source,`${scenario.name} source xml mutated`)
 }
})
