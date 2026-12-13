import type {DiagramContent} from '../../core/model'
import type {DrawioCompileOptions,DrawioEngineDocument,DrawingProjectV3} from '../types'
import {nativeStateSignature} from '../collaboration/state'
import {compileDrawio} from './index'
import {attr,parseNative,serialize,type NativeDocument} from './xml'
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

function generatedTechnicalOptions(base:DrawingProjectV3,original:NativeDocument):DrawioCompileOptions{
 const exact={profile:base.rendering.profile,preferences:base.rendering.preferences},title=[...original.cells.values()].find(entry=>attr(entry.object,'fmType')==='decoration'&&attr(entry.object,'fmRole')==='title'),orientation=base.rendering.preferences.orientation
 if(!title||attr(title.object,'fmAutoOrientation')!=='1'||orientation!=='horizontal'||attr(title.object,'fmOrientation')!==orientation)return exact
 // Project creation folds the compiler's auto-selected technical orientation
 // into rendering.preferences. Technical's automatic direction is currently the
 // same horizontal direction, so reconstruct only that provenance difference;
 // the effective orientation and every other rendering preference stay fixed.
 const preferences={...base.rendering.preferences};delete preferences.orientation
 return {profile:base.rendering.profile,preferences}
}

/** Fallback for dense generated technical groups after local placement has failed.
 * The saved XML must be exactly reproducible from the old business content; any
 * manual geometry/style/route/decoration/native-state change keeps the original error. */
export async function rebalanceGeneratedTechnical(base:DrawingProjectV3,content:DiagramContent,next:DiagramContent,original:NativeDocument):Promise<DrawioEngineDocument|undefined>{
 if(content.kind!=='technical'||next.kind!=='technical'||next.nodes.length<=content.nodes.length)return
 const retained=new Set(next.nodes.map(node=>node.id));if(content.nodes.some(node=>!retained.has(node.id)))return
 if([...original.cells.values()].some(entry=>isLocked(original,entry)))return
 const options=generatedTechnicalOptions(base,original)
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
