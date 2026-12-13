// TASK-017 路由通道窄修验收：反向共线分离与组内短边标签通道。
// 复现 agent-evaluation 夹具中此前必然失败的两类形状：
//  1. 反馈/反向边与前向边共用同一通道（dataflow 首排、architecture 层间穿越、
//     swimlane/dataflow 增量），此前编译或增量必然 OPPOSITE_ROUTE_OVERLAP。
//  2. 组内短标签边（docker→kubernetes、enrollment→class）直通间隙放不下
//     72×31 标签，此前必然 ROUTING_LABEL_NO_SPACE。
// 断言机器门禁为零、内容投影往返一致、增量修改不改写无关人工线路；
// 不替代人工视觉验收，不验证与排版无关的局部落点行为。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {DiagramContent} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {parseNative} from '../src/drawing/engine/drawio/xml'
import {mainEntry,cellSignature} from '../src/drawing/engine/drawio/state'
import {inspectNativeLayout,nativeReadonlyRoutes} from '../src/drawing/engine/drawio/routing'

interface EvaluationSample{content:DiagramContent;operations:DiagramOperation[]}
const information=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/information.json',import.meta.url),'utf8')) as EvaluationSample[]
const structure=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/structure.json',import.meta.url),'utf8')) as EvaluationSample[]
const processSamples=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/process.json',import.meta.url),'utf8')) as EvaluationSample[]
const sample=(list:EvaluationSample[],id:string)=>list.find(item=>item.content.id===id)!
const hard=(xml:string)=>inspectNativeLayout(parseNative(xml)).filter(issue=>issue.code!=='UNREADABLE_ASPECT_RATIO')

for(const id of ['eval-dataflow-1','eval-dataflow-5'])test(id+': feedback dataflow compiles without opposite shared channels and round-trips content',async()=>{
 const content=structuredClone(sample(information,id).content)
 const engine=await compileDrawio(content)
 assert.deepEqual(hard(engine.xml),[],`compile issues: ${JSON.stringify(hard(engine.xml))}`)
 assert.equal((await projectDrawio(engine.xml)).contentHash,engine.contentHash)
 // 反向反馈边不得与任何前向边共用反向共线段；机器门禁之外再核一次无显著重合。
 const routes=nativeReadonlyRoutes(parseNative(engine.xml))
 const feedback=content.edges.filter(edge=>edge.kind==='feedback').map(edge=>'fm:edge:'+edge.id)
 assert.ok(feedback.length,'fixture must contain a feedback edge')
 for(const back of routes.filter(route=>feedback.includes(route.id)))for(const other of routes){
  if(other.id===back.id)continue
  const forward=content.edges.find(edge=>'fm:edge:'+edge.id===other.id)
  if(forward?.kind==='feedback')continue
  for(let i=1;i<back.points.length;i++)for(let j=1;j<other.points.length;j++){
   const a=back.points[i-1],b=back.points[i],c=other.points[j-1],d=other.points[j]
   if(a.x===b.x&&c.x===d.x&&a.x===c.x)assert.ok(Math.sign(b.y-a.y)===Math.sign(d.y-c.y)||Math.min(Math.max(a.y,b.y),Math.max(c.y,d.y))-Math.max(Math.min(a.y,b.y),Math.min(c.y,d.y))<=1,`${id}: ${back.id} retraces ${other.id} on x=${a.x}`)
   if(a.y===b.y&&c.y===d.y&&a.y===c.y)assert.ok(Math.sign(b.x-a.x)===Math.sign(d.x-c.x)||Math.min(Math.max(a.x,b.x),Math.max(c.x,d.x))-Math.max(Math.min(a.x,b.x),Math.min(c.x,d.x))<=1,`${id}: ${back.id} retraces ${other.id} on y=${a.y}`)
  }
 }
})

test('eval-architecture-2: forward band crossings keep separated vertical channels',async()=>{
 const content=structuredClone(sample(structure,'eval-architecture-2').content)
 const engine=await compileDrawio(content)
 assert.deepEqual(hard(engine.xml),[],`compile issues: ${JSON.stringify(hard(engine.xml))}`)
 assert.equal((await projectDrawio(engine.xml)).contentHash,engine.contentHash)
})

for(const id of ['eval-swimlane-1','eval-swimlane-4','eval-swimlane-5'])test(id+': incremental swimlane insertion no longer leaves opposite overlaps',async()=>{
 const content=structuredClone(sample(processSamples,id).content)
 const engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 assert.deepEqual(hard(engine.xml),[],`baseline issues: ${JSON.stringify(hard(engine.xml))}`)
 const patched=await patchDrawio(base,structuredClone(sample(processSamples,id).operations))
 assert.deepEqual(hard(patched.xml),[],`patched issues: ${JSON.stringify(hard(patched.xml))}`)
 assert.equal((await projectDrawio(patched.xml)).contentHash,patched.contentHash)
})

test('eval-dataflow-3: incremental feedback addition succeeds and never rewrites unrelated saved routes',async()=>{
 const sampleData=sample(information,'eval-dataflow-3'),content=structuredClone(sampleData.content)
 const engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const before=parseNative(engine.xml),signatures=new Map(content.edges.map(edge=>[edge.id,cellSignature(mainEntry(before,'edge',edge.id))]))
 const patched=await patchDrawio(base,structuredClone(sampleData.operations))
 assert.deepEqual(hard(patched.xml),[],`patched issues: ${JSON.stringify(hard(patched.xml))}`)
 const after=parseNative(patched.xml)
 for(const [id,signature] of signatures){
  // e-touch 被显式改接，属于本次受影响线路；其余既有连线必须逐字节保持。
  if(id==='e-touch')continue
  assert.equal(cellSignature(mainEntry(after,'edge',id)),signature,`unrelated edge ${id} rewritten`)
 }
 assert.equal((await projectDrawio(patched.xml)).contentHash,patched.contentHash)
})

test('eval-architecture-5: short labelled intra-band edge detours through the free margin instead of failing',async()=>{
 const content=structuredClone(sample(structure,'eval-architecture-5').content)
 const engine=await compileDrawio(content)
 assert.deepEqual(hard(engine.xml),[],`compile issues: ${JSON.stringify(hard(engine.xml))}`)
 const routes=nativeReadonlyRoutes(parseNative(engine.xml)),edge=routes.find(route=>route.id==='fm:edge:e_enroll_class')!
 assert.ok(edge,'e_enroll_class route missing')
 assert.ok(edge.points.length>2,'the direct 92px channel had no label room; the accepted route must detour with real bends')
 assert.ok(edge.label,'e_enroll_class label missing')
 // 标签仍在连线 32px 预算内（门禁同时覆盖），且文本完整可读。
 const distance=Math.min(...edge.points.slice(1).map((p,i)=>{const a=edge.points[i],dx=Math.max(edge.label!.x-Math.max(a.x,p.x),Math.min(a.x,p.x)-edge.label!.x-edge.label!.w,0),dy=Math.max(edge.label!.y-Math.max(a.y,p.y),Math.min(a.y,p.y)-edge.label!.y-edge.label!.h,0);return Math.hypot(dx,dy)}))
 assert.ok(distance<=32,`label ${distance}px away from its edge`)
 assert.equal((await projectDrawio(engine.xml)).contentHash,engine.contentHash)
})

test('eval-technical-2: docker→kubernetes labelled intra-group edge compiles through a real channel',async()=>{
 const content=structuredClone(sample(structure,'eval-technical-2').content)
 const engine=await compileDrawio(content)
 assert.deepEqual(hard(engine.xml),[],`compile issues: ${JSON.stringify(hard(engine.xml))}`)
 const routes=nativeReadonlyRoutes(parseNative(engine.xml)),edge=routes.find(route=>route.id==='fm:edge:e_docker_kube')!
 assert.ok(edge?.label,'e_docker_kube label missing')
 assert.ok(edge.points.length>2,'the 48px straight gap cannot carry a 72px label; expect a routed channel')
 assert.equal((await projectDrawio(engine.xml)).contentHash,engine.contentHash)
})

test('eval-dataflow compile matrix: every information dataflow sample passes the machine gate',async()=>{
 // 防回归兜底：同夹具其余 dataflow 样本保持既有成功，不因窄修改变失败。
 for(const item of information.filter(item=>item.content.kind==='dataflow')){
  const engine=await compileDrawio(structuredClone(item.content))
  assert.deepEqual(hard(engine.xml),[],`${item.content.id} compile issues: ${JSON.stringify(hard(engine.xml))}`)
 }
})
