import type {DiagramContent} from '../../core/model'
import type {DrawioEngineDocument,DrawingProjectV3} from '../types'
import {nativeStateSignature} from '../collaboration/state'
import {compileDrawio} from './index'
import {parseNative,serialize,type NativeDocument} from './xml'
import {assertNativeLocks,isLocked} from './state'

const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
function copyAttributes(source:Element,target:Element){while(target.attributes.length)target.removeAttribute(target.attributes.item(0)!.name);for(let i=0;i<source.attributes.length;i++){const attr=source.attributes.item(i)!;target.setAttribute(attr.name,attr.value)}}
/** Rebalance only a provably untouched generated architecture when adding nodes.
 * A manual geometry, style, decoration or route mismatch always keeps local editing. */
export async function rebalanceDefaultArchitecture(base:DrawingProjectV3,content:DiagramContent,next:DiagramContent,original:NativeDocument):Promise<DrawioEngineDocument|undefined>{
 if(content.kind!=='architecture'||next.nodes.length<=content.nodes.length||content.nodes.length>60||!same(content.nodes,next.nodes.slice(0,content.nodes.length))||!same(content.edges,next.edges)||!same(content.groups,next.groups)||!same(content.lanes,next.lanes)||!same(content.phases,next.phases)||content.title!==next.title)return
 if([...original.cells.values()].some(entry=>isLocked(original,entry)))return
 const options={profile:base.rendering.profile,preferences:base.rendering.preferences}
 try{
  const expected=await compileDrawio(content,options)
  if(nativeStateSignature(expected.xml)!==nativeStateSignature(base.rendering.engine.xml))return
  const rebalanced=await compileDrawio(next,options),native=parseNative(rebalanced.xml)
  // Preserve actual document and view settings, including any custom page size.
  copyAttributes(original.file,native.file);copyAttributes(original.model,native.model)
  assertNativeLocks(native,original)
  return {...rebalanced,xml:serialize(native.document)}
 }catch{return}
}
