// Counts only for the pinned synthetic technical fixture. Never chooses fonts
// for the worker, publishes SVG, or logs text, codepoints, paths or CSS.
import {constants} from 'node:fs'
import {open} from 'node:fs/promises'
import {join} from 'node:path'
import {diagnoseFixedSVGFonts} from './linux-viewer-export-driver.mjs'

export async function technicalFontDiagnostics(svg,DOMParser,visibleCharacters,manifest,fontRoot,signal,{openFile=open}={}){
 let points
 const declarations={inlineStyles:0,styleElements:0,tooLong:0,disallowedCharacters:0,malformed:0,duplicate:0,
  names:{display:0,alignItems:0,justifyContent:0,width:0,height:0,paddingTop:0,marginLeft:0,content:0,textTransform:0,other:0},
  alignValues:{unsafeCenter:0,unsafeStart:0,unsafeEnd:0,other:0},justifyValues:{unsafeCenter:0,unsafeStart:0,unsafeEnd:0,other:0},
  displayValues:{flex:0,other:0},numericValues:{zero:0,nonnegativePx:0,negativePx:0,other:0}}
 let declarationCount=0
 const names={'display':'display','align-items':'alignItems','justify-content':'justifyContent','width':'width','height':'height','padding-top':'paddingTop','margin-left':'marginLeft','content':'content','text-transform':'textTransform'}
 const alignment={'unsafe center':'unsafeCenter','unsafe flex-start':'unsafeStart','unsafe flex-end':'unsafeEnd'}
 function classify(name,css){
  if(!/\b(?:content|text-transform)\s*:/i.test(css))return
  if(name==='style'){declarations.styleElements++;return}
  declarations.inlineStyles++
  if(css.length>65536){declarations.tooLong++;return}
  if(/[^a-zA-Z0-9:;.\- \t\r\n\f]/.test(css))declarations.disallowedCharacters++
  const parts=css.split(';');if(parts.at(-1)?.trim()==='')parts.pop()
  const seen=new Set()
  for(const part of parts){
   if(++declarationCount>100000)throw Error('VIEWER_FONT_DIAGNOSTIC_LIMIT')
   const match=/^[ \t\r\n\f]*([a-zA-Z][a-zA-Z0-9-]*)[ \t\r\n\f]*:[ \t\r\n\f]*([a-zA-Z0-9.\- \t\r\n\f]+?)[ \t\r\n\f]*$/.exec(part)
   if(!match){declarations.malformed++;continue}
   const key=match[1].toLowerCase(),value=match[2].trim().toLowerCase().replace(/[ \t\r\n\f]+/g,' ')
   if(seen.has(key))declarations.duplicate++;seen.add(key)
   declarations.names[Object.hasOwn(names,key)?names[key]:'other']++
   if(key==='align-items'||key==='justify-content')declarations[key==='align-items'?'alignValues':'justifyValues'][Object.hasOwn(alignment,value)?alignment[value]:'other']++
   else if(key==='display')declarations.displayValues[value==='flex'?'flex':'other']++
   else if(['width','height','padding-top','margin-left'].includes(key)){
    const category=value==='0'?'zero':/^\d+(?:\.\d+)?px$/.test(value)?'nonnegativePx':/^-\d+(?:\.\d+)?px$/.test(value)?'negativePx':'other'
    declarations.numericValues[category]++
   }
  }
 }
 const summary=diagnoseFixedSVGFonts(svg,DOMParser,value=>(points=visibleCharacters(value)),manifest,classify)
 const files={selected:null,opened:null,missing:null,otherErrors:null,note:'read-only availability check; worker independently reads and verifies SHA'}
 if(!points||summary.uncoveredCharacters!==0)return {...summary,declarations,files}
 const selected=new Set(),maxOperations=2000000;let operations=0
 for(const point of points){
  let match
  for(const file of manifest.files){
   for(const part of file.unicodeRange.split(',')){
    if(++operations>maxOperations)throw Error('VIEWER_FONT_DIAGNOSTIC_LIMIT')
    const parsed=/^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(part)
    if(!parsed)throw Error('VIEWER_FONT_DIAGNOSTIC_INVALID')
    const first=parseInt(parsed[1],16),last=parsed[2]?parseInt(parsed[2],16):first
    if(point>=first&&point<=last){match=file;break}
   }
   if(match)break
  }
  if(!match)throw Error('VIEWER_FONT_DIAGNOSTIC_INVALID')
  selected.add(match)
 }
 if(!selected.size)selected.add(manifest.files[0])
 if(selected.size>128)throw Error('VIEWER_FONT_DIAGNOSTIC_LIMIT')
 Object.assign(files,{selected:selected.size,opened:0,missing:0,otherErrors:0})
 for(const file of selected){
  if(signal?.aborted)throw signal.reason
  if(!/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(file?.file??''))throw Error('VIEWER_FONT_DIAGNOSTIC_INVALID')
  let handle
  try{handle=await openFile(join(fontRoot,'web',file.file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);files.opened++}
  catch(error){if(error?.code==='ENOENT')files.missing++;else files.otherErrors++}
  finally{if(handle)await handle.close()}
 }
 if(signal?.aborted)throw signal.reason
 return {...summary,declarations,files}
}
