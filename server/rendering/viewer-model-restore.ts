import {assertNativeResourceSafety,isNativeCanvasProject,nativeCanvasRenderSignature,validateNativeProject} from '../../src/drawing/engine/native-canvas'
import {projectDrawio,drawioRenderSignature} from '../../src/drawing/engine/drawio'
import {children,parseNative,serialize,type NativeDocument} from '../../src/drawing/engine/drawio/xml'
import type {NativeDrawingProject} from '../../src/drawing/engine/types'
import {NativeRenderError} from './types'

// Only attributes observed missing in the fixed viewer codec experiments.
// Unknown model settings remain a hard failure, including otherwise harmless
// attributes: this module is not a general viewer compatibility predicate.
const modelAttributes=new Set(['arrows','background','connect','fmAdapter','fmDocumentId','fmKind','fmProfile','fmProfileVersion','fold','grid','gridSize','guides','math','page','pageScale','shadow','tooltips'])
const flags=new Set(['arrows','connect','fold','grid','guides','math','page','shadow','tooltips'])
const fileAttributes=new Set(['host','modified','agent','etag','version','type','compressed','pages','fmAdapter'])
const diagramAttributes=new Set(['id','name'])
const cellTags=new Set(['root','mxCell','UserObject','object','mxGeometry','mxPoint','mxRectangle','Array'])
const unsafeAttributes=new Set(['href','src','xlink:href','link','poster'])
const unsupported=():never=>{throw new NativeRenderError('VIEWER_MODEL_UNSUPPORTED','viewer 模型不能安全复原')}

function checkModelAttribute(name:string,value:string){
 if(!modelAttributes.has(name)||value.length>256)unsupported()
 if(flags.has(name)){if(value!=='0'&&value!=='1')unsupported();return}
 if(name==='background'){if(!/^(?:none|#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8})$/i.test(value))unsupported();return}
 if(name==='gridSize'||name==='pageScale'){const number=Number(value);if(!/^(?:\d+)(?:\.\d+)?$/.test(value)||!Number.isFinite(number)||number<=0||number>10000)unsupported();return}
 if(!/^[a-zA-Z0-9_.:-]{1,128}$/.test(value))unsupported()
}

function checkEnvelope(element:Element,allowed:Set<string>){
 if(element.namespaceURI||element.prefix)unsupported()
 for(let i=0;i<element.attributes.length;i++){const item=element.attributes.item(i)!;if(!allowed.has(item.name)||item.namespaceURI||item.prefix||item.value.length>4096)unsupported()}
 for(let i=0;i<element.childNodes.length;i++){const child=element.childNodes.item(i)!;if(child.nodeType===1)continue;if(child.nodeType!==3||child.nodeValue?.trim())unsupported()}
}

/** Compare real captured cells by ID; mxCodec may reorder the flat root list. */
function sameCells(source:NativeDocument,captured:NativeDocument){
 const numericElements=new Set(['mxGeometry','mxPoint','mxRectangle']),numericAttributes=new Set(['x','y','width','height','relative'])
 const attrs=(element:Element)=>{
  const result=new Map<string,string>()
  for(let i=0;i<element.attributes.length;i++){
   const attribute=element.attributes.item(i)!,name=attribute.name
   if(attribute.namespaceURI||attribute.prefix||/^on/i.test(name)||unsafeAttributes.has(name.toLowerCase()))unsupported()
   let value=attribute.value
   if(numericElements.has(element.nodeName)&&numericAttributes.has(name)){
    const clean=value.trim();if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(clean))unsupported()
    const number=Number(clean);if(!Number.isFinite(number)||Math.abs(number)>50000||(['width','height'].includes(name)&&number<0)||(name==='relative'&&number!==0&&number!==1))unsupported()
    // Match drawioRenderSignature: absent and numeric zero are equivalent.
    if(number===0)continue
    value=String(number)
   }
   result.set(name,value)
  }
  return result
 }
 const compareElement=(left:Element,right:Element)=>{
  if(left.nodeName!==right.nodeName||!cellTags.has(left.nodeName)||left.namespaceURI||right.namespaceURI||left.prefix||right.prefix)unsupported()
  const a=attrs(left),b=attrs(right);if(a.size!==b.size)unsupported()
  for(const [key,value] of a)if(!b.has(key)||b.get(key)!==value)unsupported()
 }
 const validChildren=(parent:Element)=>{for(let i=0;i<parent.childNodes.length;i++){const child=parent.childNodes.item(i)!;if(child.nodeType===1)continue;if(child.nodeType!==3||child.nodeValue?.trim())unsupported()}return children(parent)}
 compareElement(source.root,captured.root);validChildren(source.root);validChildren(captured.root)
 if(source.cells.size!==captured.cells.size)unsupported()
 const stack:Array<[Element,Element]>=[]
 for(const [id,entry] of source.cells){const other=captured.cells.get(id)??unsupported();stack.push([entry.object,other.object])}
 while(stack.length){
  const [left,right]=stack.pop()!
  compareElement(left,right)
  const l=validChildren(left),r=validChildren(right);if(l.length!==r.length)unsupported()
  for(let i=l.length-1;i>=0;i--)stack.push([l[i],r[i]])
 }
}

/**
 * Restore only verified model attributes around an independently supplied
 * captured model. The caller must establish where the capture came from; this
 * check proves neither viewer rendering quality nor an editor save.
 */
export async function restoreCapturedViewerModel(input:NativeDrawingProject,capturedModel:string):Promise<{xml:string;scope:'model-consistency-only'}>{
 if(typeof capturedModel!=='string')unsupported()
 const project=await validateNativeProject(structuredClone(input)),sourceXML=project.rendering.engine.xml
 assertNativeResourceSafety(sourceXML)
 const source=parseNative(sourceXML),capturedXML='<mxfile><diagram>'+capturedModel+'</diagram></mxfile>'
 assertNativeResourceSafety(capturedXML)
 const captured=parseNative(capturedXML)
 checkEnvelope(source.file,fileAttributes);checkEnvelope(source.diagram,diagramAttributes);checkEnvelope(captured.file,new Set());checkEnvelope(captured.diagram,new Set())
 checkEnvelope(source.model,modelAttributes);checkEnvelope(captured.model,modelAttributes)
 if(source.model.namespaceURI||source.model.prefix||captured.model.namespaceURI||captured.model.prefix)unsupported()
 for(let i=0;i<source.model.attributes.length;i++){const attribute=source.model.attributes.item(i)!;if(attribute.namespaceURI||attribute.prefix)unsupported();checkModelAttribute(attribute.name,attribute.value)}
 for(let i=0;i<captured.model.attributes.length;i++){
  const attribute=captured.model.attributes.item(i)!;if(attribute.namespaceURI||attribute.prefix)unsupported();checkModelAttribute(attribute.name,attribute.value)
  if(!source.model.hasAttribute(attribute.name)||source.model.getAttribute(attribute.name)!==attribute.value)unsupported()
 }
 sameCells(source,captured)
 // The only imported cells are those in captured.model. Original cells are
 // never inserted or used to repair the supplied capture.
 const replacement=source.document.importNode(captured.model,true) as Element
 for(let i=0;i<source.model.attributes.length;i++){const attribute=source.model.attributes.item(i)!;if(!replacement.hasAttribute(attribute.name))replacement.setAttribute(attribute.name,attribute.value)}
 source.diagram.replaceChild(replacement,source.model)
 const xml=serialize(source.document)
 assertNativeResourceSafety(xml);parseNative(xml)
 if(drawioRenderSignature(xml)!==drawioRenderSignature(sourceXML))unsupported()
 if(isNativeCanvasProject(project)){
  if(nativeCanvasRenderSignature(xml)!==nativeCanvasRenderSignature(sourceXML))unsupported()
 }else{
  const projection=await projectDrawio(xml,project.content)
  if(projection.contentHash!==project.rendering.engine.contentHash)unsupported()
 }
 return {xml,scope:'model-consistency-only'}
}
