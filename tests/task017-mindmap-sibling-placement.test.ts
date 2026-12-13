import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {DiagramContent,DiagramNode} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'
import {compileDrawio,patchDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {attr,parseNative} from '../src/drawing/engine/drawio/xml'
import {mainEntry} from '../src/drawing/engine/drawio/state'
import {absoluteRouteBox,inspectNativeLayout,type RouteBox} from '../src/drawing/engine/drawio/routing'

interface EvaluationSample{content:DiagramContent;operations:DiagramOperation[]}
const samples=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/information.json',import.meta.url),'utf8')) as EvaluationSample[]
const regressionIds=new Set(['eval-mindmap-2','eval-mindmap-3','eval-mindmap-4','eval-mindmap-5'])
const crossStart=(box:RouteBox,horizontal:boolean)=>horizontal?box.y:box.x
const crossEnd=(box:RouteBox,horizontal:boolean)=>horizontal?box.y+box.h:box.x+box.w
const laneStart=(box:RouteBox,horizontal:boolean)=>horizontal?box.x:box.y

for(const sample of samples.filter(sample=>regressionIds.has(sample.content.id))){
 test(`${sample.content.id}: incremental mindmap child stays beyond the outermost sibling`,async()=>{
  const content=structuredClone(sample.content),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
  const before=parseNative(base.rendering.engine.xml),beforeIssues=inspectNativeLayout(before)
  assert.deepEqual(beforeIssues,[],`baseline layout issues: ${JSON.stringify(beforeIssues)}`)
  const beforeGeometry=new Map(content.nodes.map(node=>[node.id,absoluteRouteBox(before,mainEntry(before,'node',node.id))]))
  const additions=sample.operations.flatMap(operation=>operation.op==='add_node'?[operation.node]:[])
  assert.ok(additions.length,'fixture must exercise add_node operations')

  const patched=await patchDrawio(base,sample.operations),after=parseNative(patched.xml)
  assert.deepEqual(inspectNativeLayout(after),[],'incremental patch must not create overlap or non-orthogonal routes')
  for(const [id,old] of beforeGeometry){
   const current=absoluteRouteBox(after,mainEntry(after,'node',id))
   for(const key of ['x','y','w','h'] as const)assert.equal(current[key],old[key],`unrelated node ${id} geometry ${key} must be preserved`)
  }

  const title=[...before.cells.values()].find(entry=>attr(entry.object,'fmType')==='decoration'&&attr(entry.object,'fmRole')==='title')
  assert.ok(title,'compiled mindmap orientation metadata missing')
  const horizontal=attr(title.object,'fmOrientation')==='horizontal'
  assert.equal(horizontal,true,'agent-evaluation mindmaps use the compact horizontal tree orientation')
  const first=additions[0],siblings=content.nodes.filter(node=>node.parentId===first.parentId).map(node=>absoluteRouteBox(before,mainEntry(before,'node',node.id)))
  assert.ok(siblings.length,'first fixture addition must have existing siblings')
  const outermost=siblings.reduce((a,b)=>crossEnd(a,horizontal)>=crossEnd(b,horizontal)?a:b),placed=absoluteRouteBox(after,mainEntry(after,'node',first.id))
  assert.ok(crossStart(placed,horizontal)>=crossEnd(outermost,horizontal),`${first.id} must start beyond the outermost existing sibling`)
  // A densely packed exact corridor may be shifted inward slightly so independent parent-edge stems remain visible.
  assert.ok(Math.abs(laneStart(placed,horizontal)-laneStart(outermost,horizontal))<=24,`${first.id} must remain in the sibling tree lane`)

  const byParent=new Map<string,DiagramNode[]>()
  for(const node of additions)if(node.parentId)byParent.set(node.parentId,[...(byParent.get(node.parentId)??[]),node])
  for(const [parentId,children] of byParent){
   if(children.length<2)continue
   for(let index=1;index<children.length;index++){
    const previous=absoluteRouteBox(after,mainEntry(after,'node',children[index-1].id)),current=absoluteRouteBox(after,mainEntry(after,'node',children[index].id))
    assert.ok(crossStart(current,horizontal)>=crossEnd(previous,horizontal),`${children[index].id} must append beyond ${children[index-1].id} under ${parentId}`)
    assert.ok(Math.abs(laneStart(current,horizontal)-laneStart(previous,horizontal))<=24,`${children[index].id} must keep the sibling tree lane under ${parentId}`)
   }
  }
 })
}
