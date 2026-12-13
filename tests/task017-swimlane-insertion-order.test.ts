import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {DiagramContent} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'
import {applyContentOperations,composeDocument,extractContent} from '../src/drawing/core/layers'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {attr,parseNative,serialize,type NativeDocument} from '../src/drawing/engine/drawio/xml'
import {box,mainEntry} from '../src/drawing/engine/drawio/state'
import {absoluteRouteBox,inspectNativeLayout,type RouteBox} from '../src/drawing/engine/drawio/routing'

interface EvaluationSample{content:DiagramContent;operations:DiagramOperation[]}
const equipment=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/equipment.json',import.meta.url),'utf8')) as EvaluationSample[]
const sample=equipment.find(item=>item.content.id==='eval-swimlane-1')!
const geometry=(native:NativeDocument,ids:string[])=>new Map(ids.map(id=>[id,absoluteRouteBox(native,mainEntry(native,'node',id))] as const))
const hardIssues=(native:NativeDocument)=>inspectNativeLayout(native).filter(issue=>issue.code!=='UNREADABLE_ASPECT_RATIO')
const sameBox=(actual:RouteBox|undefined,expected:RouteBox|undefined,message:string)=>{assert.ok(actual,message+': missing actual geometry');assert.ok(expected,message+': missing expected geometry');assert.deepEqual(actual,expected,message)}

async function patchedEquipment(){
 const content=structuredClone(sample.content),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const before=parseNative(engine.xml),beforeGeometry=geometry(before,content.nodes.map(node=>node.id))
 const patched=await patchDrawio(base,structuredClone(sample.operations)),after=parseNative(patched.xml)
 return {content,before,beforeGeometry,patched,after}
}

test('equipment swimlane scan insertion uses the successor slot and keeps a clean projection',async()=>{
 const {content,beforeGeometry,patched,after}=await patchedEquipment()
 const scan=absoluteRouteBox(after,mainEntry(after,'node','scan')),deliver=absoluteRouteBox(after,mainEntry(after,'node','deliver')),beforeDeliver=beforeGeometry.get('deliver')!
 assert.equal(scan.y,beforeDeliver.y,'the inserted node must occupy the successor’s original vertical slot')
 assert.equal(deliver.y,beforeDeliver.y+scan.h+64,'the successor must move down by the inserted height plus the 64px rhythm')
 assert.ok(scan.y<deliver.y,'scan top must be above deliver')
 assert.ok(scan.y+scan.h/2<deliver.y+deliver.h/2,'scan center must be above deliver center')
 sameBox(absoluteRouteBox(after,mainEntry(after,'node','register')),beforeGeometry.get('register'),'register geometry must be unchanged')
 assert.deepEqual(hardIssues(after),[])
 const projection=await projectDrawio(patched.xml),expected=extractContent(applyContentOperations(composeDocument(content),structuredClone(sample.operations)))
 assert.equal(projection.contentHash,patched.contentHash)
 assert.deepEqual(projection.content,expected)
})

test('equipment insertion movement is limited to the successor and row-reflowed later phases',async()=>{
 const {content,before,beforeGeometry,after}=await patchedEquipment()
 const scan=absoluteRouteBox(after,mainEntry(after,'node','scan'))
 const beforePhase=box(mainEntry(before,'phase','ph-handover')),afterPhase=box(mainEntry(after,'phase','ph-handover')),rowGrowth=afterPhase.height-beforePhase.height
 assert.ok(rowGrowth>0,'this fixture must exercise phase growth')
 const deliverBefore=beforeGeometry.get('deliver')!,deliverAfter=absoluteRouteBox(after,mainEntry(after,'node','deliver'))
 assert.equal(deliverAfter.x,deliverBefore.x)
 assert.equal(deliverAfter.w,deliverBefore.w)
 assert.equal(deliverAfter.h,deliverBefore.h)
 assert.equal(deliverAfter.y,deliverBefore.y+scan.h+64)
 for(const id of content.nodes.map(node=>node.id)){
  const currentEntry=mainEntry(after,'node',id),current=absoluteRouteBox(after,currentEntry),original=beforeGeometry.get(id)!
  assert.equal(attr(currentEntry.cell,'style'),attr(mainEntry(before,'node',id).cell,'style'),`${id} style must be preserved`)
  if(['use','returnDev','inspect','done'].includes(id)){
   assert.equal(current.x,original.x,`${id} x must be preserved`)
   assert.equal(current.w,original.w,`${id} width must be preserved`)
   assert.equal(current.h,original.h,`${id} height must be preserved`)
   assert.equal(current.y,original.y+rowGrowth,`${id} may move only through later-row table reflow`)
  }else if(id!=='deliver')sameBox(current,original,`unrelated node ${id} must keep absolute geometry`)
 }
 for(const id of ['submit','check','replace','register'])sameBox(absoluteRouteBox(after,mainEntry(after,'node',id)),beforeGeometry.get(id),`${id} must keep absolute geometry`)
})

test('multiple same-intersection successors use the topmost successor and shift the lower chain together',async()=>{
 const content=structuredClone(sample.content)
 content.nodes.push({id:'pack',kind:'task',label:'装箱记录',laneId:'warehouse',phaseId:'ph-handover'})
 content.edges.push({id:'deliver-pack',source:'deliver',target:'pack'})
 const engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1}),before=parseNative(engine.xml)
 const deliverBefore=absoluteRouteBox(before,mainEntry(before,'node','deliver')),packBefore=absoluteRouteBox(before,mainEntry(before,'node','pack'))
 const patched=await patchDrawio(base,[{op:'add_node',node:{id:'scan',kind:'task',label:'扫码核验设备',laneId:'warehouse',phaseId:'ph-handover'}},{op:'add_edge',edge:{id:'scan-deliver',source:'scan',target:'deliver'}},{op:'add_edge',edge:{id:'scan-pack',source:'scan',target:'pack'}}]),after=parseNative(patched.xml)
 const scan=absoluteRouteBox(after,mainEntry(after,'node','scan')),deliver=absoluteRouteBox(after,mainEntry(after,'node','deliver')),pack=absoluteRouteBox(after,mainEntry(after,'node','pack'))
 assert.equal(scan.y,deliverBefore.y,'the topmost successor must supply the insertion slot')
 assert.equal(deliver.y,deliverBefore.y+scan.h+64)
 assert.equal(pack.y,packBefore.y+scan.h+64)
 assert.equal(pack.y-(deliver.y+deliver.h),packBefore.y-(deliverBefore.y+deliverBefore.h),'relative vertical spacing inside the shifted chain must be preserved')
 assert.equal(deliver.x,deliverBefore.x)
 assert.equal(pack.x,packBefore.x)
 assert.deepEqual(hardIssues(after),[])
 assert.equal((await projectDrawio(patched.xml)).contentHash,patched.contentHash)
})

test('a new node without a same-intersection successor keeps append-at-bottom geometry',async()=>{
 const content=structuredClone(sample.content),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const before=parseNative(engine.xml),deliverBefore=absoluteRouteBox(before,mainEntry(before,'node','deliver')),registerBefore=absoluteRouteBox(before,mainEntry(before,'node','register'))
 const patched=await patchDrawio(base,[{op:'add_node',node:{id:'independent-check',kind:'task',label:'补充核对',laneId:'warehouse',phaseId:'ph-handover'}},{op:'add_edge',edge:{id:'independent-use',source:'independent-check',target:'use'}}]),after=parseNative(patched.xml)
 const added=absoluteRouteBox(after,mainEntry(after,'node','independent-check')),deliverAfter=absoluteRouteBox(after,mainEntry(after,'node','deliver'))
 sameBox(deliverAfter,deliverBefore,'an addition without a same-intersection successor must not move deliver')
 sameBox(absoluteRouteBox(after,mainEntry(after,'node','register')),registerBefore,'append-only addition must not move the same-phase peer')
 assert.equal(added.y,deliverBefore.y+deliverBefore.h+64,'the existing bottom-plus-64px append rhythm must be retained')
 assert.ok(added.y>deliverAfter.y)
 assert.deepEqual(hardIssues(after),[])
 assert.equal((await projectDrawio(patched.xml)).contentHash,patched.contentHash)
})

test('a feedback return alone is not treated as a forward insertion successor',async()=>{
 const content=structuredClone(sample.content),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const before=parseNative(engine.xml),deliverBefore=absoluteRouteBox(before,mainEntry(before,'node','deliver'))
 const patched=await patchDrawio(base,[{op:'add_node',node:{id:'return-fix',kind:'task',label:'退回补正',laneId:'warehouse',phaseId:'ph-handover'}},{op:'add_edge',edge:{id:'return-fix-edge',source:'return-fix',target:'deliver',kind:'feedback'}}]),after=parseNative(patched.xml)
 const added=absoluteRouteBox(after,mainEntry(after,'node','return-fix'))
 sameBox(absoluteRouteBox(after,mainEntry(after,'node','deliver')),deliverBefore,'a feedback return must not move its upstream target')
 assert.equal(added.y,deliverBefore.y+deliverBefore.h+64,'feedback-only addition keeps the append rhythm')
 assert.deepEqual(hardIssues(after),[])
 assert.equal((await projectDrawio(patched.xml)).contentHash,patched.contentHash)
})

test('a locked insertion successor rejects without rewriting the source document',async()=>{
 const content=structuredClone(sample.content),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const native=parseNative(base.rendering.engine.xml),deliver=mainEntry(native,'node','deliver')
 deliver.cell.setAttribute('style',attr(deliver.cell,'style')+'locked=1;')
 const lockedXml=serialize(native.document)
 base.rendering.engine.xml=lockedXml
 await assert.rejects(patchDrawio(base,structuredClone(sample.operations)),/LOCKED_OBJECT/)
 assert.equal(base.rendering.engine.xml,lockedXml)
})
