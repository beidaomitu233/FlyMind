import {test} from 'node:test'
import assert from 'node:assert/strict'
import {businessContent} from './fixtures/native-business'
import {compileDrawio,patchDrawio,projectDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {parseNative} from '../src/drawing/engine/drawio/xml'
import {mainEntry} from '../src/drawing/engine/drawio/state'
import {absoluteRouteBox,inspectNativeLayout} from '../src/drawing/engine/drawio/routing'
import type {DiagramEdge,DiagramNode} from '../src/drawing/core/model'
import type {DiagramOperation} from '../src/drawing/core/operations'

const review:DiagramNode={id:'review',kind:'task',label:'主管复核'}
const paths=[
 {name:'第一条边',id:'a',source:'start',target:'task'},
 {name:'第二条边',id:'b',source:'task',target:'end'}
] as const
const encodings=[
 {id:'retarget',name:'保留原边 ID 调整 target'},
 {id:'split',name:'删除旧边并新增两条边'}
] as const

function insertion(path:typeof paths[number],encoding:typeof encodings[number]['id']){
 const incoming:DiagramEdge={id:'review-in',source:path.source,target:review.id}
 const outgoing:DiagramEdge={id:'review-out',source:review.id,target:path.target}
 const operations:DiagramOperation[]=encoding==='retarget'
  ?[
   {op:'add_node',node:review},
   {op:'update_edge',id:path.id,changes:{target:review.id}},
   {op:'add_edge',edge:outgoing}
  ]
  :[
   {op:'add_node',node:review},
   {op:'remove_edge',id:path.id},
   {op:'add_edge',edge:incoming},
   {op:'add_edge',edge:outgoing}
  ]
 return {incoming,outgoing,operations}
}

for(const orientation of ['vertical','horizontal'] as const)for(const path of paths)for(const encoding of encodings){
 test(`flowchart ${orientation}: ${path.name}插入主管复核（${encoding.name}）`,async()=>{
  const content=businessContent('flowchart',`task022-${orientation}-${path.id}-${encoding.id}`),preferences={orientation} as const
  const base=await createDrawingProject(content,await compileDrawio(content,{preferences}),{preferences,createdAt:1,updatedAt:1})
  const before=parseNative(base.rendering.engine.xml),beforeIssues=inspectNativeLayout(before)
  assert.deepEqual(beforeIssues,[],`基线布局缺陷: ${JSON.stringify(beforeIssues)}`)
  const beforeGeometry=new Map(content.nodes.map(node=>[node.id,absoluteRouteBox(before,mainEntry(before,'node',node.id))]))
  const {incoming,outgoing,operations}=insertion(path,encoding.id)
  const patched=await patchDrawio(base,operations),after=parseNative(patched.xml)

  for(const [id,old] of beforeGeometry){
   const current=absoluteRouteBox(after,mainEntry(after,'node',id))
   for(const key of ['x','y','w','h'] as const)assert.equal(current[key],old[key],`原节点 ${id} 几何 ${key} 不应变化`)
  }
  const issues=inspectNativeLayout(after)
  assert.deepEqual(issues,beforeIssues,`inspectNativeLayout 新增缺陷: ${JSON.stringify(issues)}`)

  const reopened=await projectDrawio(patched.xml),byId=new Map(reopened.content.edges.map(edge=>[edge.id,edge]))
  const first=encoding.id==='retarget'?byId.get(path.id):byId.get(incoming.id)
  if(encoding.id==='split')assert.equal(byId.has(path.id),false,'删除旧边编码不得保留原边 ID')
  assert.equal(first?.source,path.source,'插入段入口拓扑')
  assert.equal(first?.target,review.id,'插入段应进入主管复核')
  assert.equal(byId.get(outgoing.id)?.source,review.id,'复核出口来源拓扑')
  assert.equal(byId.get(outgoing.id)?.target,path.target,'复核出口应回到原目标')

  const expectedEdges=encoding.id==='retarget'
   ?[...content.edges.map(edge=>edge.id===path.id?{...edge,target:review.id}:edge),outgoing]
   :[...content.edges.filter(edge=>edge.id!==path.id),incoming,outgoing]
  assert.equal(reopened.contentHash,patched.contentHash,'保存重开后的内容哈希应一致')
  assert.deepEqual(reopened.content,{...content,nodes:[...content.nodes,review],edges:expectedEdges},'保存重开后的业务内容应一致')
 })
}
