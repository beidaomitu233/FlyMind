import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sampleFor} from '../src/drawing/core/samples'
import {extractContent} from '../src/drawing/core/layers'
import {compileDrawio,projectDrawio,drawioRenderSignature} from '../src/drawing/engine/drawio'
import {createDrawingProject} from '../src/drawing/engine/project'
import {createNativeCanvasProject,nativeCanvasRenderSignature} from '../src/drawing/engine/native-canvas'
import {parseNative,attr,children,element,serialize,type NativeDocument} from '../src/drawing/engine/drawio/xml'
import {box,geometry,setBox,setStyle} from '../src/drawing/engine/drawio/state'
import type {DrawingProjectV3,NativeDrawingProject} from '../src/drawing/engine/types'
import {restoreCapturedViewerModel} from '../server/rendering/viewer-model-restore'

const kinds=['flowchart','swimlane','mindmap','architecture','dataflow'] as const
async function fixed(kind:typeof kinds[number]){const content=extractContent(sampleFor(kind));return createDrawingProject(content,await compileDrawio(content),{createdAt:1,updatedAt:1})}
function capture(project:NativeDrawingProject,edit?:(native:NativeDocument)=>void){
 const native=parseNative(project.rendering.engine.xml)
 for(let i=native.model.attributes.length-1;i>=0;i--)native.model.removeAttribute(native.model.attributes.item(i)!.name)
 edit?.(native);return serialize(native.model)
}
const one=(n:NativeDocument,type:string,id:string)=>{const entries=[...n.cells.values()].filter(e=>attr(e.object,'fmType')===type&&attr(e.object,'fmId')===id&&(attr(e.object,'fmRole')??'main')==='main');assert.equal(entries.length,1);return entries[0]}

test('fixed five diagram kinds restore source model fields around supplied cells',async()=>{
 for(const kind of kinds){
  const project=await fixed(kind),source=project.rendering.engine.xml,model=capture(project),result=await restoreCapturedViewerModel(project,model)
  assert.equal(result.scope,'model-consistency-only');assert.equal(project.rendering.engine.xml,source)
  assert.equal(drawioRenderSignature(result.xml),drawioRenderSignature(source));assert.equal((await projectDrawio(result.xml)).contentHash,project.rendering.engine.contentHash)
  const original=parseNative(source),restored=parseNative(result.xml);assert.equal(restored.cells.size,original.cells.size)
  for(let i=0;i<original.model.attributes.length;i++){const item=original.model.attributes.item(i)!;assert.equal(restored.model.getAttribute(item.name),item.value)}
 }
})

test('manual node, style, waypoints and unbound text survive without source cell repair',async()=>{
 const project=await fixed('flowchart'),before=project.rendering.engine.xml,n=parseNative(before),node=one(n,'node','f2'),edge=one(n,'edge','fe0'),old=box(node)
 setBox(node,{x:old.x+17,y:old.y+13,width:old.width+36,height:old.height+18});setStyle(node,{fillColor:'#f4e3bd',strokeColor:'#5b3b17',strokeWidth:3})
 const edgeGeometry=geometry(edge);for(const prior of children(edgeGeometry,'Array').filter(x=>attr(x,'as')==='points'))edgeGeometry.removeChild(prior)
 const points=element(n.document,'Array',{as:'points'});points.appendChild(element(n.document,'mxPoint',{x:140,y:310}));points.appendChild(element(n.document,'mxPoint',{x:360,y:310}));edgeGeometry.appendChild(points)
 const note=element(n.document,'mxCell',{id:'manual-probe-text',value:'离线手工标注',vertex:1,parent:'1',style:'text;html=0;fontFamily=Noto Sans CJK SC;fontSize=14;'});note.appendChild(element(n.document,'mxGeometry',{x:420,y:80,width:150,height:34,as:'geometry'}));n.root.appendChild(note)
 const edited=serialize(n.document),manual:DrawingProjectV3={...project,rendering:{...project.rendering,engine:{...project.rendering.engine,xml:edited}}}
 assert.notEqual(drawioRenderSignature(before),drawioRenderSignature(edited));assert.equal((await projectDrawio(edited)).contentHash,project.rendering.engine.contentHash)
 const model=capture(manual),result=await restoreCapturedViewerModel(manual,model)
 assert.equal(drawioRenderSignature(result.xml),drawioRenderSignature(edited));assert.ok(parseNative(result.xml).cells.has('manual-probe-text'))
 const altered=capture(manual,native=>{const target=one(native,'node','f2');geometry(target).setAttribute('x','999')})
 await assert.rejects(restoreCapturedViewerModel(manual,altered),/VIEWER_MODEL_UNSUPPORTED/)
 const missing=capture(manual,native=>native.root.removeChild(native.cells.get('manual-probe-text')!.object))
 await assert.rejects(restoreCapturedViewerModel(manual,missing),/VIEWER_MODEL_UNSUPPORTED/)
})

test('accepts codec flat-root reordering when each parent sibling order is unchanged',async()=>{
 const project=await fixed('flowchart'),original=parseNative(project.rendering.engine.xml)
 const flatIds=(n:NativeDocument)=>children(n.root).map(e=>attr(e,'id')??attr(children(e,'mxCell')[0],'id'))
 const originalIds=flatIds(original)
 const model=capture(project,n=>{
  const groups=new Map<string,Element[]>()
  for(const entry of n.cells.values()){const parent=attr(entry.cell,'parent')??'',group=groups.get(parent)??[];group.push(entry.object);groups.set(parent,group)}
  for(const group of [...groups.values()].reverse())for(const entry of group)n.root.appendChild(entry)
  assert.notDeepEqual(flatIds(parseNative(serialize(n.document))),originalIds)
 })
 const restored=await restoreCapturedViewerModel(project,model)
 assert.notDeepEqual(flatIds(parseNative(restored.xml)),originalIds,'output must retain captured root order')
 assert.equal(drawioRenderSignature(restored.xml),drawioRenderSignature(project.rendering.engine.xml))
})

test('rejects reordering two siblings even if all cell IDs and contents match',async()=>{
 const project=await fixed('flowchart')
 const model=capture(project,n=>{const a=one(n,'node','f1'),b=one(n,'node','f2'),order=children(n.root);assert.equal(attr(a.cell,'parent'),attr(b.cell,'parent'));assert.ok(order.indexOf(a.object)<order.indexOf(b.object));n.root.insertBefore(b.object,a.object)})
 await assert.rejects(restoreCapturedViewerModel(project,model),/VIEWER_MODEL_UNSUPPORTED/)
})

test('output imports supplied captured cells rather than substituting source cells',async()=>{
 const project=await fixed('flowchart'),original=one(parseNative(project.rendering.engine.xml),'node','f2').cell
 const names=(element:Element)=>Array.from({length:element.attributes.length},(_,i)=>element.attributes.item(i)!.name)
 const capturedModel=capture(project,n=>{const cell=one(n,'node','f2').cell,value=cell.getAttribute('vertex')!;cell.removeAttribute('vertex');cell.setAttribute('vertex',value)})
 const captured=one(parseNative('<mxfile><diagram>'+capturedModel+'</diagram></mxfile>'),'node','f2').cell
 assert.notDeepEqual(names(captured),names(original),'fixture must change attribute order without changing values')
 const result=await restoreCapturedViewerModel(project,capturedModel),restored=one(parseNative(result.xml),'node','f2').cell
 assert.deepEqual(names(restored),names(captured));assert.notDeepEqual(names(restored),names(original))
})

test('canvas-only compares actual captured cells without inventing business projection',async()=>{
 const xml='<mxfile><diagram id="p" name="canvas"><mxGraphModel grid="1"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="v" value="固定文本" vertex="1" parent="1" style="text;html=0;"><mxGeometry x="10" y="20" width="100" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
 const project=await createNativeCanvasProject(xml,{id:'canvas-fixture',title:'画布',createdAt:1,updatedAt:1}),result=await restoreCapturedViewerModel(project,capture(project))
 assert.equal(result.scope,'model-consistency-only');assert.equal(nativeCanvasRenderSignature(result.xml),nativeCanvasRenderSignature(xml))
 await assert.rejects(restoreCapturedViewerModel(project,capture(project,n=>n.cells.get('v')!.cell.setAttribute('style','ellipse;'))),/VIEWER_MODEL_UNSUPPORTED/)
})

test('rejects unknown model fields, changed cells, injected attributes, invalid references and XML',async()=>{
 const project=await fixed('flowchart')
 const variants:Array<(n:NativeDocument)=>void>=[
  n=>n.model.setAttribute('unknownSetting','x'),
  n=>n.model.setAttribute('xmlns:unknown','https://example.invalid/ns'),
  n=>n.model.setAttribute('grid','0'),
  n=>n.model.setAttribute('background','url(https://example.invalid/x)'),
  n=>one(n,'node','f2').cell.setAttribute('style','image=https://example.invalid/x;'),
  n=>one(n,'node','f2').object.setAttribute('label','不同的捕获文本'),
  n=>one(n,'node','f2').cell.setAttribute('value','额外的捕获内容'),
  n=>one(n,'node','f2').object.setAttribute('fmKind','other'),
  n=>geometry(one(n,'node','f2')).setAttribute('width','999'),
  n=>geometry(one(n,'node','f2')).setAttribute('width','NaN'),
  ...['0x10','0b1','Infinity','','  '].map(value=>(n:NativeDocument)=>geometry(one(n,'node','f2')).setAttribute('width',value)),
  n=>one(n,'edge','fe0').cell.setAttribute('source','missing'),
  n=>n.root.appendChild(element(n.document,'mxCell',{id:'1',parent:'0'})),
  n=>n.root.appendChild(element(n.document,'mxCell',{id:'extra',vertex:1,parent:'1'})),
  n=>one(n,'node','f2').cell.setAttribute('onload','alert(1)'),
  n=>one(n,'node','f2').object.setAttribute('link','https://example.invalid/'),
  n=>geometry(one(n,'node','f2')).appendChild(n.document.createComment('unrecognized')),
 ]
 for(const edit of variants)await assert.rejects(restoreCapturedViewerModel(project,capture(project,edit)))
 for(const [key,value] of [['relative','0x1'],['relative','0b1'],['x','0x0'],['x','0b0'],['x',''],['x','  '],['x','Infinity']] as const){
  const tricky=capture(project,n=>geometry(one(n,'edge','fe0')).setAttribute(key,value))
  await assert.rejects(restoreCapturedViewerModel(project,tricky),/VIEWER_MODEL_UNSUPPORTED/)
 }
 const zeroNormalized=capture(project,n=>{const edge=geometry(one(n,'edge','fe0'));assert.equal(edge.hasAttribute('x'),false);edge.setAttribute('x','-0e0');assert.equal(edge.getAttribute('relative'),'1');edge.setAttribute('relative','1e0')})
 assert.equal(drawioRenderSignature((await restoreCapturedViewerModel(project,zeroNormalized)).xml),drawioRenderSignature(project.rendering.engine.xml))
 for(const invalid of ['<!DOCTYPE mxGraphModel [<!ENTITY x "x">]><mxGraphModel/>','<mxGraphModel><root>','<mxGraphModel><root/></mxGraphModel><mxGraphModel/>','</diagram><diagram><mxGraphModel><root/></mxGraphModel></diagram><diagram>','<mxGraphModel>'+ 'x'.repeat(5*1024*1024)+'</mxGraphModel>'])await assert.rejects(restoreCapturedViewerModel(project,invalid))
 const changed=structuredClone(project),native=parseNative(changed.rendering.engine.xml);native.model.setAttribute('unknownSetting','x');changed.rendering.engine.xml=serialize(native.document)
 await assert.rejects(restoreCapturedViewerModel(changed,capture(changed)),/VIEWER_MODEL_UNSUPPORTED/)
 const polluted=structuredClone(project),pollutedNative=parseNative(polluted.rendering.engine.xml);one(pollutedNative,'node','f2').object.setAttribute('onload','alert(1)');polluted.rendering.engine.xml=serialize(pollutedNative.document)
 await assert.rejects(restoreCapturedViewerModel(polluted,capture(polluted)),/VIEWER_MODEL_UNSUPPORTED/)
})
