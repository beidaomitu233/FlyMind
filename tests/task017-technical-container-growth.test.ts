import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import type {DiagramContent} from '../src/drawing/core/model'
import {compileDrawio,patchDrawio} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {attr,children,element,parseNative,type NativeDocument} from '../src/drawing/engine/drawio/xml'
import {box,mainEntry,setBox} from '../src/drawing/engine/drawio/state'
import {absoluteRouteBox,inspectNativeLayout,nativeForbiddenRegions,nativeReadonlyRoutes} from '../src/drawing/engine/drawio/routing'
import {assertNoWorseLocalLayout,growLocalContainer} from '../src/drawing/engine/drawio/local-layout'

function technicalContent():DiagramContent{
 return {
  schemaVersion:1,
  id:'task017-technical-growth',
  title:'技术容器扩容验证',
  kind:'technical',
  nodes:[
   {id:'grow',kind:'module',label:'Vue 前端',technology:'vue',groupId:'app'},
   {id:'api',kind:'module',label:'Spring Boot',technology:'springboot',groupId:'service'},
   {id:'redis',kind:'module',label:'Redis',technology:'redis',groupId:'service'}
  ],
  edges:[{id:'data',source:'api',target:'redis',label:'数据'}],
  lanes:[],
  phases:[],
  groups:[{id:'app',label:'应用组件'},{id:'service',label:'服务组件'}]
 }
}
async function technicalNative(){
 return parseNative((await compileDrawio(technicalContent())).xml)
}
/** Save a fixed orthogonal service route whose vertical channel is clear of the
 * old external title but exactly where that title recenters after widening. */
function addCrossingChannel(native:NativeDocument){
 const layer=mainEntry(native,'layer','app'),edge=mainEntry(native,'edge','data'),bounds=absoluteRouteBox(native,layer),route=nativeReadonlyRoutes(native).find(r=>r.id===edge.id)!
 const first=route.points[0],last=route.points.at(-1)!,channelX=bounds.x+bounds.w-30,top=bounds.y-50,bottom=bounds.y+150,geometry=children(edge.cell,'mxGeometry')[0]
 for(const old of children(geometry,'Array'))geometry.removeChild(old)
 const points=element(native.document,'Array',{as:'points'})
 for(const [x,y] of [[first.x,top],[channelX,top],[channelX,bottom],[last.x,bottom]])points.appendChild(element(native.document,'mxPoint',{x,y}))
 geometry.appendChild(points)
 edge.cell.setAttribute('style',attr(edge.cell,'style')+';noEdgeStyle=1;')
 return {channelX,edge}
}

test('technical growth refuses to cover a lower peer external title before its region body',async()=>{
 const content:DiagramContent={
  schemaVersion:1,
  id:'task017-peer-title',
  title:'层间标题验证',
  kind:'technical',
  nodes:[
   {id:'grow',kind:'module',label:'Vue',technology:'vue',groupId:'app'},
   {id:'api',kind:'module',label:'Spring Boot',technology:'springboot',groupId:'service'},
   {id:'docker',kind:'module',label:'Docker',technology:'docker',groupId:'ops'}
  ],
  edges:[],
  lanes:[],
  phases:[],
  groups:[{id:'app',label:'应用'},{id:'service',label:'服务'},{id:'ops',label:'运维'}]
 }
 const native=parseNative((await compileDrawio(content)).xml),layer=mainEntry(native,'layer','app'),child=mainEntry(native,'node','grow'),ops=absoluteRouteBox(native,mainEntry(native,'layer','ops')),opsTitle=nativeForbiddenRegions(native).find(region=>region.id==='fm:layer:ops:external-title')!
 assert.ok(opsTitle)
 setBox(child,{y:300})
 const originalHeight=box(layer).height,expectedHeight=300+box(child).height+24,candidateBottom=absoluteRouteBox(native,layer).y+expectedHeight
 assert.ok(candidateBottom>opsTitle.y&&candidateBottom<ops.y,'the isolated hazard must be the peer title strip, not the lower region body')
 assert.throws(()=>growLocalContainer(native,layer,child),/LOCAL_CONTAINER_NO_SPACE/)
 assert.equal(box(layer).height,originalHeight,'failed growth must leave the container geometry untouched')
})

test('technical external-title growth refuses to recenter across a fixed vertical route',async()=>{
 const native=await technicalNative(),{channelX,edge}=addCrossingChannel(native),layer=mainEntry(native,'layer','app'),child=mainEntry(native,'node','grow'),oldTitle=nativeForbiddenRegions(native).find(region=>region.id===layer.id+':external-title')!
 assert.ok(channelX>oldTitle.x+oldTitle.w,'the fixed channel must start clear of the old title')
 assert.deepEqual(inspectNativeLayout(native),[])
 setBox(child,{x:80})
 const originalWidth=box(layer).width,expectedWidth=80+box(child).width+24
 assert.throws(()=>growLocalContainer(native,layer,child),/LOCAL_CONTAINER_NO_SPACE/)
 assert.equal(box(layer).width,originalWidth,'failed growth must leave the container geometry untouched')
 // Prove that this really is the previously accepted hazardous candidate: if it
 // were applied, the widened group's top title would intersect the fixed route.
 setBox(layer,{width:expectedWidth})
 assert.ok(inspectNativeLayout(native).some(issue=>issue.code==='ROUTE_THROUGH_SHAPE'&&issue.cellIds.includes(edge.id)&&issue.cellIds.includes(layer.id+':external-title')))
})

test('technical external-title growth still expands when the recentered title is clear',async()=>{
 const native=await technicalNative(),layer=mainEntry(native,'layer','app'),child=mainEntry(native,'node','grow')
 assert.deepEqual(inspectNativeLayout(native),[])
 setBox(child,{x:80})
 const expectedWidth=80+box(child).width+24,originalHeight=box(layer).height
 growLocalContainer(native,layer,child)
 assert.equal(box(layer).width,expectedWidth)
 assert.equal(box(layer).height,originalHeight)
 assert.deepEqual(inspectNativeLayout(native),[])
})

test('eval-technical-4 incremental file-service addition finishes without the services title route collision',async()=>{
 const fixture=JSON.parse(readFileSync(new URL('./fixtures/agent-evaluation/structure.json',import.meta.url),'utf8')).find((item:any)=>item.content.id==='eval-technical-4')
 assert.ok(fixture)
 const content=structuredClone(fixture.content) as DiagramContent,engine=await compileDrawio(content),base=await createDrawingProject(content,engine,{createdAt:1,updatedAt:1}),before=parseNative(base.rendering.engine.xml)
 const beforeNodes=new Map(content.nodes.map(node=>[node.id,absoluteRouteBox(before,mainEntry(before,'node',node.id))]))
 const patched=await patchDrawio(base,fixture.operations),after=parseNative(patched.xml)
 assertNoWorseLocalLayout(before,after)
 assert.deepEqual(inspectNativeLayout(after),[])
 for(const [id,position] of beforeNodes)assert.deepEqual(absoluteRouteBox(after,mainEntry(after,'node',id)),position,`pre-existing node ${id} must not be rebalanced`)
 assert.ok(mainEntry(after,'node','fileService'))
})
