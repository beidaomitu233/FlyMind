import {markdownOutline,xmindOutlines,MAX_IMPORT_OUTLINE_PARTS} from './import-outline'
import {mindmapMarkdown} from './export-outline'
import type {DiagramContent} from '../core/model'
import {DOMParser,DOMImplementation,XMLSerializer} from '@xmldom/xmldom'
/** Browser-only selection/scanning. Server previews remain authoritative for structure and XML. */
export const MAX_IMPORT_SCAN_ENTRIES=500
export const MAX_IMPORT_BATCH_SOURCES=150
export const MAX_IMPORT_BATCH_BYTES=40_000_000
export const MAX_IMPORT_FILE_BYTES=2_500_000
export interface ImportFile {name:string;size:number;webkitRelativePath?:string;arrayBuffer():Promise<ArrayBuffer>}
export interface ImportSelection {file:ImportFile;path:string}
export interface ImportCandidate {itemId:string;path:string;name:string;status:'ready'|'duplicate'|'conflict'|'unsupported';reason?:string;preferredItemId?:string;format?:'content'|'project'|'drawio';data?:string;sourceId?:string;warnings?:string[];part?:{kind:'sheet'|'page';index:number;title?:string}}
export interface ImportDirectoryEntry {name:string;isFile:boolean;isDirectory:boolean;file?(success:(file:ImportFile)=>void,error:(error:Error)=>void):void;createReader?():{readEntries(success:(entries:ImportDirectoryEntry[])=>void,error:(error:Error)=>void):void}}
export function importRelativePath(value:string):string{
 if(!value||value.length>1024||/[\\:\u0000]/.test(value)||value.startsWith('/')||value.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.'))||/\.(lnk|url)$/i.test(value))throw new Error('不支持隐藏文件、链接或非相对来源路径')
 return value
}
export function selectImportFiles(files:Iterable<ImportFile>):ImportSelection[]{
 const result:ImportSelection[]=[];let count=0
 for(const file of files){if(++count>MAX_IMPORT_SCAN_ENTRIES)throw new Error(`一次最多扫描${MAX_IMPORT_SCAN_ENTRIES}个文件`);try{result.push({file,path:importRelativePath(file.webkitRelativePath||file.name)})}catch{/* Hidden/system paths are not opened. */}}
 return result.sort((a,b)=>a.path.localeCompare(b.path))
}
export async function scanImportEntries(entries:Iterable<ImportDirectoryEntry>):Promise<ImportSelection[]>{
 const result:ImportSelection[]=[];let count=0
 async function visit(entry:ImportDirectoryEntry,parent=''){
  if(++count>MAX_IMPORT_SCAN_ENTRIES)throw new Error(`一次最多扫描${MAX_IMPORT_SCAN_ENTRIES}个目录条目`)
  let path:string;try{path=importRelativePath(parent+entry.name)}catch{return}
  if(entry.isFile&&entry.file){const file=await new Promise<ImportFile>((ok,no)=>entry.file!(ok,no));result.push({file,path})}
  else if(entry.isDirectory&&entry.createReader){const reader=entry.createReader();for(;;){const children=await new Promise<ImportDirectoryEntry[]>((ok,no)=>reader.readEntries(ok,no));if(!children.length)break;for(const child of children)await visit(child,path+'/')}}
  else throw new Error('浏览器未提供安全的本地文件或目录条目')
 }
 for(const entry of entries)await visit(entry)
 return result.sort((a,b)=>a.path.localeCompare(b.path))
}
function stable(value:unknown):string{if(Array.isArray(value))return '['+value.map(stable).join(',')+']';if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable((value as Record<string,unknown>)[k])).join(',')+'}';return JSON.stringify(value)}
async function sha(bytes:Uint8Array){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(bytes).buffer))).map(v=>v.toString(16).padStart(2,'0')).join('')}
function base64(bytes:Uint8Array){let text='';for(let n=0;n<bytes.length;n+=32768)text+=String.fromCharCode(...bytes.subarray(n,n+32768));return btoa(text)}

export interface DrawioPageSplit {index:number;xml:string;title?:string}
/** Split a clean multi-page mxfile into deterministic single-page documents.
 * Anything unexpected falls back to the unsplit passthrough so the server-side
 * validation remains the only structural authority. */
export function splitDrawioPages(text:string):{status:'unsplit'}|{status:'too-many';count:number}|{status:'split';pages:DrawioPageSplit[]}{
 const unsplit=()=>({status:'unsplit' as const})
 let source=text
 if(source.charCodeAt(0)===0xFEFF)source=source.slice(1)
 if(!source.trimStart().startsWith('<'))return unsplit()
 const errors:string[]=[]
 let doc:any
 try{doc=new DOMParser({errorHandler:{warning:m=>errors.push(String(m)),error:m=>errors.push(String(m)),fatalError:m=>errors.push(String(m))}}).parseFromString(source,'application/xml')}catch{return unsplit()}
 if(errors.length||!doc||doc.documentElement?.nodeName!=='mxfile')return unsplit()
 const file=doc.documentElement,pages:any[]=[]
 for(let i=0;i<file.childNodes.length;i++){const node=file.childNodes.item(i);if(node?.nodeType!==1){if((node?.nodeType===3||node?.nodeType===4)&&node.nodeValue?.trim())return unsplit();continue}if(node.nodeName!=='diagram')return unsplit();pages.push(node)}
 if(pages.length<2)return unsplit()
 if(pages.length>MAX_IMPORT_OUTLINE_PARTS)return {status:'too-many',count:pages.length}
 return {status:'split',pages:pages.map((page,index)=>{
  const single=new DOMImplementation().createDocument(null,'mxfile',null),root=single.documentElement!
  for(let j=0;j<file.attributes.length;j++){const a=file.attributes.item(j)!;root.setAttribute(a.name,a.value)}
  root.appendChild(single.importNode(page,true))
  const name=page.getAttribute('name')
  return {index,xml:new XMLSerializer().serializeToString(single),...(name?.trim()?{title:name.trim().slice(0,120)}:{})}
 })}
}

function companionKey(path:string):string|undefined{
 const slash=path.lastIndexOf('/'),directory=slash<0?'':path.slice(0,slash)
 let base=slash<0?path:path.slice(slash+1)
 const lower=base.toLowerCase()
 for(const extension of ['.project.json','.markdown','.json','.md'])if(lower.endsWith(extension)){base=base.slice(0,-extension.length);break}
 base=base.replace(/_\d{8}-\d{6}-\d{3}$/,'')
 return base?directory+'\0'+base:undefined
}

function normalizedMindmap(value:DiagramContent):string|null{
 try{return mindmapMarkdown(value)}catch{return null}
}

/** JSON comparison only selects candidates; malformed business fields must still fail server preview. */
export async function identifyImportCandidates(selection:ImportSelection[]):Promise<ImportCandidate[]>{
 if(selection.length>MAX_IMPORT_SCAN_ENTRIES)throw new Error(`一次最多扫描${MAX_IMPORT_SCAN_ENTRIES}个文件`)
 const rows:ImportCandidate[]=[],seen=new Map<string,ImportCandidate>(),business=new Map<string,Array<{row:ImportCandidate;content:string;render?:string}>>(),drawioData=new Map<string,ImportCandidate>()
 const outlines=new Map<ImportCandidate,string>(),businessContent=new Map<ImportCandidate,DiagramContent>()
 const encoder=new TextEncoder()
 let bytesTotal=0
 for(const selected of selection){
  const path=importRelativePath(selected.path),file=selected.file,extension=path.toLowerCase()
  const unsupported=(reason:string)=>{rows.push({itemId:'unsupported_'+rows.length,path,name:file.name,status:'unsupported',reason})}
  if(!/\.(json|drawio|xml|md|markdown|xmind)$/.test(extension)){unsupported(/\.(png|svg)$/.test(extension)?'伴随图片不另建图；仅图片不能还原节点':'不支持此文件格式');continue}
  if(file.size>MAX_IMPORT_FILE_BYTES){unsupported('单源超过2,500,000字节');continue}
  const bytes=new Uint8Array(await file.arrayBuffer());bytesTotal+=bytes.length
  if(bytes.length!==file.size||bytes.length>MAX_IMPORT_FILE_BYTES||bytesTotal>MAX_IMPORT_BATCH_BYTES)throw new Error(`导入来源大小变化或合计超过${Math.floor(MAX_IMPORT_BATCH_BYTES/1_000_000)}MB`)
  const digest=await sha(bytes),baseId='item_'+await sha(encoder.encode(path+'\n'+digest))
  const duplicate=seen.get(digest)
  if(duplicate){rows.push({itemId:baseId,path,name:file.name,status:'duplicate',preferredItemId:duplicate.itemId,reason:'相同来源字节'});continue}
  const produced:ImportCandidate[]=[]
  try{
   let text='';if(!/\.xmind$/.test(extension)){try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw Error('仅接受UTF-8来源')}}
   if(/\.(md|markdown|xmind)$/.test(extension)){
    const parts=/\.xmind$/.test(extension)?xmindOutlines(bytes,digest):[markdownOutline(text,file.name,digest)],multi=parts.length>1
    const markdown=/\.(md|markdown)$/.test(extension)
    for(const[partIndex,part]of parts.entries()){
     const row:ImportCandidate={itemId:multi?'item_'+await sha(encoder.encode(path+'\nsheet'+partIndex+'\n'+digest)):baseId,path,name:file.name,status:'ready',format:'content',sourceId:part.content.id,data:base64(encoder.encode(JSON.stringify(part.content))),...(part.warnings.length?{warnings:part.warnings}:{}),...(part.part?{part:part.part}:{})}
     if(markdown&&!part.warnings.length){
      const normalized=normalizedMindmap(part.content)
      if(normalized)outlines.set(row,normalized)
     }
     produced.push(row)
    }
   }
   else if(/\.(drawio|xml)$/.test(extension)){
    if(!text.trimStart().startsWith('<'))throw Error('不是XML来源')
    const split=splitDrawioPages(text)
    if(split.status==='too-many'){rows.push({itemId:baseId,path,name:file.name,status:'unsupported',reason:`共 ${split.count} 页，一次最多拆分 ${MAX_IMPORT_OUTLINE_PARTS} 页，请先在 draw.io 中拆分为多个文件`});continue}
    if(split.status==='unsplit')produced.push({itemId:baseId,path,name:file.name,status:'ready',format:'drawio',data:base64(bytes)})
    else for(const page of split.pages){
     const data=base64(encoder.encode(page.xml)),row:ImportCandidate={itemId:'item_'+await sha(encoder.encode(path+'\npage'+page.index+'\n'+digest)),path,name:file.name,status:'ready',format:'drawio',data,part:{kind:'page',index:page.index,...(page.title?{title:page.title}:{})}}
     produced.push(row)
    }
   }
   else{
    const value=JSON.parse(text) as {schemaVersion?:number;id?:string;content?:{id?:string};rendering?:unknown;mode?:string}
    const row:ImportCandidate={itemId:baseId,path,name:file.name,status:'ready'}
    if(value.schemaVersion===1&&typeof value.id==='string'){row.format='content';row.sourceId=value.id}
    else if([2,3].includes(value.schemaVersion??0)&&(typeof value.content?.id==='string'||value.mode==='canvas-only'&&typeof value.id==='string')){row.format='project';row.sourceId=value.content?.id??value.id}
    else throw Error('不是content或完整单图project')
    row.data=base64(bytes)
    if(value.mode!=='canvas-only'){
     const content=(row.format==='content'?value:value.content) as DiagramContent|undefined
     if(content?.kind==='mindmap')businessContent.set(row,content)
     const list=business.get(row.sourceId!)??[];list.push({row,content:stable(row.format==='content'?value:value.content),...(row.format==='project'?{render:stable(value.rendering)}:{})});business.set(row.sourceId!,list)
    }
    produced.push(row)
   }
  }catch(e){
   rows.push({itemId:baseId,path,name:file.name,status:'unsupported',reason:e instanceof Error?e.message:String(e)});continue
  }
  // Byte-identical drawio pages (across pages or files) would import as one diagram
  // server-side anyway; mark the later copies before the user selects them.
  for(const row of produced){
   if(row.format==='drawio'&&row.data){
    const dataDigest=await sha(encoder.encode(row.data)),prior=drawioData.get(dataDigest)
    if(prior){row.status='duplicate';row.preferredItemId=prior.itemId;row.reason='与其他 draw.io 页或文件内容完全一致'}
    else drawioData.set(dataDigest,row)
   }
   rows.push(row)
  }
  if(produced.length)seen.set(digest,produced[0])
 }
 for(const list of business.values()){
  if(list.length<2)continue
  const contents=new Set(list.map(v=>v.content)),full=list.filter(v=>v.render!==undefined)
  if(contents.size>1||new Set(full.map(v=>v.render)).size>1){for(const {row}of list){row.status='conflict';row.reason='同一来源ID存在不同业务内容或完整人工排版，请明确选择'}continue}
  const preferred=full[0]?.row??list[0].row
  for(const {row}of list)if(row!==preferred){row.status='duplicate';row.preferredItemId=preferred.itemId;row.reason='与项目文件内容一致，优先保留完整排版'}
 }
 const byId=new Map(rows.map(row=>[row.itemId,row]))
 if(outlines.size&&businessContent.size){
  // Byte-identical files can have different names. Compare each path, but normalize each source once.
  const groups=new Map<string,Set<ImportCandidate>>()
  const names=new Map<ImportCandidate,Set<string>>()
  for(const row of rows){
   const key=companionKey(row.path)
   if(!key)continue
   const original=!row.data&&row.preferredItemId?byId.get(row.preferredItemId):row
   if(!original)continue
   if(outlines.has(original)&&/\.(md|markdown)$/i.test(row.path)){
    const keys=names.get(original)??new Set<string>()
    keys.add(key)
    names.set(original,keys)
   }else if(businessContent.has(original)&&/\.json$/i.test(row.path)){
    const source=original.preferredItemId?byId.get(original.preferredItemId):original
    if(!source)continue
    const candidates=groups.get(key)??new Set<ImportCandidate>()
    candidates.add(source)
    groups.set(key,candidates)
   }
  }
  const normalized=new Map<ImportCandidate,string|null>()
  for(const [row,keys] of names){
   const matches=new Set<ImportCandidate>()
   for(const key of keys){
    const candidates=groups.get(key)
    if(!candidates||candidates.size!==1)continue
    const [source]=candidates
    if(source.status!=='ready')continue
    const content=businessContent.get(source)
    if(!content)continue
    if(!normalized.has(source))normalized.set(source,normalizedMindmap(content))
    if(normalized.get(source)===outlines.get(row))matches.add(source)
   }
   if(matches.size!==1)continue
   const [source]=matches
   row.status='duplicate'
   row.preferredItemId=source.itemId
   row.reason='大纲与同名脑图一致，优先保留图形文件'
  }
 }
 for(const row of rows)if(row.status==='duplicate'){
  let selected=byId.get(row.preferredItemId!),steps=0
  while(selected?.status==='duplicate'&&selected.preferredItemId&&steps++<rows.length)selected=byId.get(selected.preferredItemId)
  if(selected?.status==='conflict'){row.status='conflict';row.reason=selected.reason;delete row.preferredItemId}
  else if(selected)row.preferredItemId=selected.itemId
 }
 // The batch budget counts distinct diagrams after byte and business-source dedup, never raw file count.
 const unique=new Set(rows.filter(row=>row.status==='ready'||row.status==='conflict').map(row=>row.sourceId??row.itemId))
 if(unique.size>MAX_IMPORT_BATCH_SOURCES)throw new Error(`共${selection.length}个文件、${unique.size}份不同图形，一次最多预检${MAX_IMPORT_BATCH_SOURCES}份规范源，请分批导入`)
 return rows
}
