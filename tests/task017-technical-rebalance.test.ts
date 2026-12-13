// TASK-017 dense technical fallback: whole generated-layout recompilation is
// allowed only after bounded local placement fails and the saved generated state
// is exactly reproducible. Manual native state and successful local patches must
// keep the existing incremental behavior.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {DiagramContent} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'
import {applyContentOperations,composeDocument,extractContent} from '../src/drawing/core/layers'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {businessContent} from './fixtures/native-business'
import {attr,parseNative,serialize} from '../src/drawing/engine/drawio/xml'
import {box,cellSignature,mainEntry,setBox} from '../src/drawing/engine/drawio/state'
import {absoluteRouteBox,inspectNativeLayout} from '../src/drawing/engine/drawio/routing'

interface EvaluationSample{content:DiagramContent;operations:DiagramOperation[]}
const structure=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/structure.json',import.meta.url),'utf8')) as EvaluationSample[]
const sample=(id:string)=>structure.find(item=>item.content.id===id)!
const hard=(xml:string)=>inspectNativeLayout(parseNative(xml)).filter(issue=>issue.code!=='UNREADABLE_ASPECT_RATIO')
const createBase=async(content:DiagramContent)=>createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1})

for(const id of ['eval-technical-2','eval-technical-4'])test(id+': dense generated technical patch succeeds with a clean projection and layout',async()=>{
 const data=sample(id),content=structuredClone(data.content),base=await createBase(content)
 const patched=await patchDrawio(base,structuredClone(data.operations)),projection=await projectDrawio(patched.xml),expected=extractContent(applyContentOperations(composeDocument(content),structuredClone(data.operations)))
 assert.equal(projection.contentHash,patched.contentHash)
 assert.deepEqual(projection.content,expected)
 const issues=hard(patched.xml),routeThroughShape=issues.some(issue=>issue.code==='ROUTE_THROUGH_SHAPE')
 assert.deepEqual(issues,[],`patched issues: ${JSON.stringify(issues)}`)
 const native=parseNative(patched.xml),added=expected.nodes.filter(node=>!content.nodes.some(old=>old.id===node.id))
 assert.ok(added.length,'fixture must add at least one node')
 for(const node of added){
  const entry=mainEntry(native,'node',node.id),geometry=box(entry)
  assert.ok(geometry.width>0&&geometry.height>0,`${node.id} has no laid-out shape`)
  if(node.groupId)assert.equal(attr(entry.cell,'parent'),mainEntry(native,'layer',node.groupId).id)
 }
 if(id==='eval-technical-4')assert.equal(routeThroughShape,false)
})

test('manual geometry or style in the saved technical XML disables fallback and preserves the original failure',async()=>{
 const data=sample('eval-technical-2'),content=structuredClone(data.content),base=await createBase(content),native=parseNative(base.rendering.engine.xml),entry=mainEntry(native,'node','api')
 setBox(entry,{x:box(entry).x+7});entry.cell.setAttribute('style',attr(entry.cell,'style')+';strokeWidth=3;')
 const manualXml=serialize(native.document),projection=await projectDrawio(manualXml,base.content)
 base.content=projection.content;base.rendering.engine={...base.rendering.engine,xml:manualXml,contentHash:projection.contentHash}
 await assert.rejects(patchDrawio(base,structuredClone(data.operations)),/LOCAL_CONTAINER_NO_SPACE|LOCAL_LAYOUT_CONFLICT/)
 assert.equal(base.rendering.engine.xml,manualXml)
 assert.ok(base.rendering.engine.xml.includes('strokeWidth=3'),'manual style must not be erased by a generated recompilation')
})

test('a technical addition that local placement already handles is not whole-recompiled',async()=>{
 const content=businessContent('technical','task017-local-control'),base=await createBase(content),before=parseNative(base.rendering.engine.xml)
 const beforeSignatures=new Map(content.nodes.map(node=>[node.id,cellSignature(mainEntry(before,'node',node.id))] as const)),beforeBoxes=new Map(content.nodes.map(node=>[node.id,box(mainEntry(before,'node',node.id))] as const)),beforeAbsolute=new Map(content.nodes.map(node=>[node.id,absoluteRouteBox(before,mainEntry(before,'node',node.id))] as const))
 const operations:DiagramOperation[]=[{op:'add_node',node:{id:'cache',kind:'module',label:'Redis',technology:'redis'}},{op:'add_edge',edge:{id:'cache-edge',source:'task',target:'cache',label:'缓存'}}]
 const patched=await patchDrawio(base,structuredClone(operations)),after=parseNative(patched.xml),issues=hard(patched.xml)
 assert.deepEqual(issues,[],`patched issues: ${JSON.stringify(issues)}`)
 for(const node of content.nodes){
  assert.equal(cellSignature(mainEntry(after,'node',node.id)),beforeSignatures.get(node.id),`${node.id} native bytes/signature changed`)
  assert.deepEqual(box(mainEntry(after,'node',node.id)),beforeBoxes.get(node.id),`${node.id} box changed`)
  assert.deepEqual(absoluteRouteBox(after,mainEntry(after,'node',node.id)),beforeAbsolute.get(node.id),`${node.id} absolute box changed`)
 }
 // This control is not vacuous: a whole generated recompile of the same target
 // content would shift the main chain right for the new loose cache node.
 const next=extractContent(applyContentOperations(composeDocument(content),structuredClone(operations))),whole=parseNative((await compileDrawio(next,{profile:base.rendering.profile,preferences:base.rendering.preferences})).xml)
 assert.notDeepEqual(absoluteRouteBox(whole,mainEntry(whole,'node','entry')),beforeAbsolute.get('entry'))
})
