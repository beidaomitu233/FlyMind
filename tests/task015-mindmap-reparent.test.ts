import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blankDocument} from '../src/drawing/core/samples'
import {validateDocument,mindmapReparentError,type DiagramDocument} from '../src/drawing/core/model'
import {applyOperations} from '../src/drawing/core/operations'
import {businessContent} from './fixtures/native-business'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {parseNative,serialize,attr,children,element} from '../src/drawing/engine/drawio/xml'
import {mainEntry,cellSignature} from '../src/drawing/engine/drawio/state'

function mindmapDocument():DiagramDocument{
 const d=blankDocument('mindmap')
 d.nodes[0].id='root';d.nodes[0].label='中心主题'
 d.nodes.push(
  {id:'a',kind:'topic',label:'分支 A',parentId:'root'},
  {id:'a1',kind:'topic',label:'子分支 A1',parentId:'a'},
  {id:'b',kind:'topic',label:'分支 B',parentId:'root'},
  {id:'note',kind:'note',label:'独立说明'}
 )
 d.presentation.positions={a1:{x:300,y:200}}
 return validateDocument(d)
}

test('mindmap reparent helper gives precise product feedback before mutation',()=>{
 const d=mindmapDocument()
 assert.equal(mindmapReparentError(d,'a1','b'),undefined)
 assert.equal(mindmapReparentError(d,'root','a'),'ROOT_TOPIC')
 assert.equal(mindmapReparentError(d,'a','a'),'SELF')
 assert.equal(mindmapReparentError(d,'a','a1'),'DESCENDANT')
 assert.equal(mindmapReparentError(d,'a1','note'),'TARGET_NOT_TOPIC')
 assert.equal(mindmapReparentError(d,'note','b'),'UNSUPPORTED_NODE')
 assert.equal(mindmapReparentError(d,'a1','missing'),'TARGET_NOT_FOUND')
 assert.equal(mindmapReparentError(d,'missing','b'),'NODE_NOT_FOUND')
 assert.equal(mindmapReparentError({...d,kind:'flowchart'},'a1','b'),'NOT_MINDMAP')
})
test('business update_node reparenting is atomic and clears only the moved node position',()=>{
 const before=mindmapDocument(),after=applyOperations(before,[{op:'update_node',id:'a1',changes:{parentId:'b'}}])
 assert.equal(after.nodes.find(n=>n.id==='a1')?.parentId,'b')
 assert.equal(after.presentation.positions?.a1,undefined)
 assert.equal(before.nodes.find(n=>n.id==='a1')?.parentId,'a')
 assert.deepEqual(before.presentation.positions?.a1,{x:300,y:200})
})
test('root, self, descendant and illegal-target reparenting are rejected by authoritative validation',()=>{
 for(const [id,parentId,pattern] of [
  ['root','a',/中心主题/],['a','a',/循环/],['a','a1',/循环/],['a1','note',/说明文字/],['a1','missing',/父节点不存在/]
 ] as const){
  const before=mindmapDocument(),serialized=JSON.stringify(before)
  assert.throws(()=>applyOperations(before,[{op:'update_node',id,changes:{parentId}}]),pattern)
  assert.equal(JSON.stringify(before),serialized)
 }
})
test('native mindmap reparent rewires the derived parent edge while preserving unrelated native geometry',async()=>{
 const content=businessContent('mindmap','task015-reparent'),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const before=parseNative(base.rendering.engine.xml),rootSignature=cellSignature(mainEntry(before,'node','root')),taskSignature=cellSignature(mainEntry(before,'node','task'))
 const patched=await patchDrawio(base,[{op:'update_node',id:'deliver',changes:{parentId:'task'}}]),after=parseNative(patched.xml)
 const parentEdge=[...after.cells.values()].find(e=>attr(e.object,'fmRole')==='parent-edge'&&attr(e.object,'fmChildId')==='deliver')
 assert.ok(parentEdge)
 assert.equal(attr(parentEdge!.cell,'source'),mainEntry(after,'node','task').id)
 assert.equal(attr(parentEdge!.cell,'target'),mainEntry(after,'node','deliver').id)
 assert.equal(cellSignature(mainEntry(after,'node','root')),rootSignature)
 assert.equal(cellSignature(mainEntry(after,'node','task')),taskSignature)
 assert.equal((await projectDrawio(patched.xml)).content.nodes.find(n=>n.id==='deliver')?.parentId,'task')
})
test('collapsed and derived visibility attributes survive projection and unrelated business patches',async()=>{
 const content=businessContent('mindmap','task015-fold-native'),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const native=parseNative(base.rendering.engine.xml),topic=mainEntry(native,'node','task'),child=mainEntry(native,'node','deliver')
 topic.cell.setAttribute('collapsed','1');child.cell.setAttribute('visible','0')
 const foldedEdge=[...native.cells.values()].find(e=>attr(e.object,'fmRole')==='parent-edge'&&attr(e.object,'fmChildId')==='deliver')
 foldedEdge?.cell.setAttribute('visible','0')
 base.rendering.engine={...base.rendering.engine,xml:serialize(native.document)}
 const projected=await projectDrawio(base.rendering.engine.xml)
 assert.equal(projected.content.nodes.length,3)
 const patched=await patchDrawio(base,[{op:'update_node',id:'root',changes:{label:'受理中心'}}]),after=parseNative(patched.xml)
 assert.equal(attr(mainEntry(after,'node','task').cell,'collapsed'),'1')
 assert.equal(attr(mainEntry(after,'node','deliver').cell,'visible'),'0')
 assert.equal(attr(after.cells.get(foldedEdge!.id)!.cell,'visible'),'0')
})
test('native patch rejects an illegal mindmap reparent without changing the source XML',async()=>{
 const content=businessContent('mindmap','task015-invalid-reparent'),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1}),source=base.rendering.engine.xml
 await assert.rejects(patchDrawio(base,[{op:'update_node',id:'root',changes:{parentId:'task'}}]),/中心主题/)
 assert.equal(base.rendering.engine.xml,source)
 await assert.rejects(patchDrawio(base,[{op:'update_node',id:'task',changes:{parentId:'task'}}]),/循环/)
 assert.equal(base.rendering.engine.xml,source)
})
for(const kind of ['mindmap','flowchart'] as const)test(`${kind} annotation creation produces an independent editable note without a fake connector`,async()=>{
 const content=businessContent(kind,'task015-note-'+kind),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const patched=await patchDrawio(base,[{op:'add_node',node:{id:'note-1',kind:'note',label:'说明文字'}}]),after=parseNative(patched.xml),entry=mainEntry(after,'node','note-1')
 assert.equal(attr(entry.object,'fmKind'),'note');assert.equal(attr(entry.object,'fmParentId'),undefined)
 assert.equal((await projectDrawio(patched.xml)).content.nodes.find(n=>n.id==='note-1')?.kind,'note')
 for(const cell of after.cells.values())if(attr(cell.cell,'edge')==='1'){assert.ok(attr(cell.cell,'source'),`${kind} edge ${cell.id} source must not dangle`);assert.ok(attr(cell.cell,'target'),`${kind} edge ${cell.id} target must not dangle`)}
})
test('manual orthogonal bend points on a business edge survive an unrelated native patch and endpoints never dangle',async()=>{
 const content=businessContent('flowchart','task015-bends'),engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1})
 const native=parseNative(base.rendering.engine.xml),edge=mainEntry(native,'edge','a'),geometry=children(edge.cell,'mxGeometry')[0]
 for(const old of children(geometry,'Array'))geometry.removeChild(old)
 const points=element(native.document,'Array',{as:'points'})
 points.appendChild(element(native.document,'mxPoint',{x:220,y:140}))
 points.appendChild(element(native.document,'mxPoint',{x:220,y:220}))
 geometry.appendChild(points)
 edge.cell.setAttribute('style',attr(edge.cell,'style')+';noEdgeStyle=1;')
 base.rendering.engine={...base.rendering.engine,xml:serialize(native.document)}
 const patched=await patchDrawio(base,[{op:'update_node',id:'end',changes:{label:'完成并归档'}}]),after=parseNative(patched.xml),afterEdge=mainEntry(after,'edge','a')
 const persisted=children(children(afterEdge.cell,'mxGeometry')[0],'Array').flatMap(array=>children(array,'mxPoint')).map(point=>[attr(point,'x'),attr(point,'y')])
 assert.deepEqual(persisted,[['220','140'],['220','220']])
 assert.ok(attr(afterEdge.cell,'source'));assert.ok(attr(afterEdge.cell,'target'))
})
