import type {DiagramContent,DiagramNode} from '../core/model'
import {Unzip,UnzipInflate} from 'fflate'

/** One independently importable unit converted from an outline source. */
export interface OutlineConversion {
 content:DiagramContent
 /** Detected source information that this conversion genuinely cannot keep. */
 warnings:string[]
 /** Present when one source file yields several independently selectable parts. */
 part?:{kind:'sheet';index:number;title?:string}
}

export const MAX_IMPORT_OUTLINE_PARTS=50

/** XMind content.json keys whose presence means user data this import cannot represent. */
function xmindLosses(sheet:unknown):string[]{
 const counts={notes:0,labels:0,markers:0,links:0,images:0,scopes:0,relationships:0,styled:false,structured:false}
 const relationshipCount=Array.isArray((sheet as {relationships?:unknown})?.relationships)?(sheet as {relationships:unknown[]}).relationships!.length:0
 counts.relationships=relationshipCount
 let budget=200_000
 const visit=(value:unknown)=>{
  if(--budget<0)return
  if(Array.isArray(value)){for(const item of value)visit(item);return}
  if(!value||typeof value!=='object')return
  const record=value as Record<string,unknown>
  if(record.notes!==undefined)counts.notes++
  if(Array.isArray(record.labels)&&record.labels.length)counts.labels++
  if(Array.isArray(record.markers)&&record.markers.length)counts.markers++
  else if(record.markers&&typeof record.markers==='object')counts.markers++
  if(typeof record.href==='string'&&record.href.trim())counts.links++
  if(record.image!==undefined)counts.images++
  if(Array.isArray(record.boundaries)&&record.boundaries.length)counts.scopes++
  if(Array.isArray(record.summaries)&&record.summaries.length)counts.scopes++
  if(Array.isArray(record.callout)&&record.callout.length)counts.notes+=record.callout.length
  if(record.style!==undefined||record.theme!==undefined)counts.styled=true
  if(typeof record.structureClass==='string'&&record.structureClass)counts.structured=true
  for(const key of Object.keys(record))if(!['notes','labels','markers','href','image','boundaries','summaries','style','theme','structureClass'].includes(key))visit(record[key])
 }
 visit(sheet)
 const warnings:string[]=[]
 if(counts.structured)warnings.push('原图的布局结构（如逻辑图/鱼骨图/自由分布）不保留，按思维导图重新排版')
 if(counts.relationships)warnings.push(`${counts.relationships} 条关系线不保留`)
 if(counts.notes)warnings.push(`${counts.notes} 处备注或标注不保留`)
 if(counts.labels)warnings.push(`${counts.labels} 处主题标签不保留`)
 if(counts.markers)warnings.push(`${counts.markers} 处图标标记（优先级/进度等）不保留`)
 if(counts.links)warnings.push(`${counts.links} 处超链接或附件不保留`)
 if(counts.images)warnings.push(`${counts.images} 处图片不保留`)
 if(counts.scopes)warnings.push(`${counts.scopes} 处边界框或概要不保留`)
 if(counts.styled)warnings.push('主题与样式设置不保留，按默认外观排版')
 return warnings
}

/** Read modern XMind content.json and convert every sheet into an independently selectable outline. */
export function xmindOutlines(bytes:Uint8Array,digest:string):OutlineConversion[]{
 let found=0,entries=0,size=0,complete=false;const chunks:Uint8Array[]=[]
 const unzip=new Unzip(file=>{
  if(++entries>500)throw Error('XMind 文件包含过多条目')
  if(file.name!=='content.json')return
  if(++found>1||file.originalSize!==undefined&&file.originalSize>4_000_000)throw Error('XMind 内容重复或超过展开预算')
  file.ondata=(error,data,final)=>{if(error)throw error;size+=data.length;if(size>4_000_000)throw Error('XMind 内容超过展开预算');chunks.push(data);if(final)complete=true};file.start()
 });unzip.register(UnzipInflate)
 for(let i=0;i<bytes.length;i+=4096)unzip.push(bytes.subarray(i,i+4096),i+4096>=bytes.length)
 if(found!==1||!complete)throw Error('仅支持含 content.json 的新版 XMind 文件')
 const data=new Uint8Array(size);let pos=0;for(const chunk of chunks){data.set(chunk,pos);pos+=chunk.length}
 let sheets:any;try{sheets=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}catch{throw Error('XMind 内容不是有效的 UTF-8 JSON')}
 if(!Array.isArray(sheets)||!sheets.length||sheets.some(sheet=>!sheet?.rootTopic))throw Error('XMind 内容缺少有效工作表')
 if(sheets.length>MAX_IMPORT_OUTLINE_PARTS)throw Error(`XMind 含 ${sheets.length} 张工作表，一次最多拆分 ${MAX_IMPORT_OUTLINE_PARTS} 张，请先拆分文件`)
 const multi=sheets.length>1
 return sheets.map((sheet,index)=>{
  const nodes:DiagramNode[]=[]
  function visit(topic:any,parentId?:string,depth=0){
   if(depth>128||!topic||typeof topic!=='object'||typeof topic.title!=='string'||!topic.title.trim()||topic.title.length>500||nodes.length>=500)throw Error('XMind 主题无效、层级过深或超过 500 项')
   const id='topic_'+nodes.length;nodes.push({id,label:topic.title.trim(),kind:'topic',...(parentId?{parentId}:{})})
   const attached=topic.children?.attached??[];if(!Array.isArray(attached))throw Error('XMind 子主题格式无效')
   for(const child of attached)visit(child,id,depth+1)
  }
  visit(sheet.rootTopic)
  // A single-sheet file keeps the long-standing unsuffixed identity so a re-import
  // still matches the originally registered source; sheets of a multi-sheet file
  // must never collapse into one diagram.
  const id='xmind_'+digest.slice(0,40)+(multi?'_s'+index:'')
  const content:DiagramContent={schemaVersion:1,id,title:nodes[0].label.slice(0,160),kind:'mindmap',nodes,edges:[],lanes:[],phases:[],groups:[]}
  const warnings=xmindLosses(sheet)
  return {content,warnings,...(multi?{part:{kind:'sheet' as const,index,...(typeof sheet.title==='string'&&sheet.title.trim()?{title:sheet.title.trim().slice(0,160)}:{})}}:{})}
 })
}

/** Import headings and nested list items as editable topics, without guessing prose structure. */
export function markdownOutline(text:string,filename:string,digest:string):OutlineConversion{
 const lines=(text.charCodeAt(0)===0xFEFF?text.slice(1):text).split(/\r?\n/),nodes:DiagramNode[]=[]
 const fallback=filename.replace(/\.(md|markdown)$/i,'').trim().slice(0,160)||'导入大纲'
 let root='',headingStack:Array<{level:number;id:string}>=[],listStack:Array<{indent:number;id:string}>=[]
 let topLevel=0,inline=0,tasks=0
 const restoreClosingHashes=(label:string)=>{
  const closing=/([ \t]+)(\\*)(#+)$/.exec(label)
  if(!closing)return label
  if(!closing[2])return label.slice(0,closing.index)
  return label.slice(0,closing.index)+closing[1]+'\\'.repeat(Math.floor(closing[2].length/2))+closing[3]
 }
 const headingOf=(raw:string)=>{
  const match=/^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(raw)
  if(!match)return null
  return {level:match[1].length,label:restoreClosingHashes(match[2].replace(/\s+$/,''))}
 }
 const indentColumns=(indent:string)=>{let column=0;for(const char of indent)column=char==='\t'?column+4-column%4:column+1;return column}
 for(const raw of lines)if(raw.trim()&&headingOf(raw)?.level===1)topLevel++
 const sharedTopLevel=topLevel>1
 const scan=(label:string)=>{
  const links=(label.match(/!?\[[^\]]*\]\([^)]*\)/g)??[]).length,marks=(label.match(/\*\*|__|`/g)??[]).length
  if(links||marks)inline++
  if(/^\[(?: |x|X)\]\s+/.test(label))tasks++
 }
 const add=(label:string,parentId?:string)=>{if(!label.trim()||label.length>500||nodes.length>=500)throw Error('大纲主题须为 1–500 字，最多 500 项');scan(label);const id='topic_'+nodes.length;nodes.push({id,label:label.trim(),kind:'topic',...(parentId?{parentId}:{})});return id}
 for(const raw of lines){
  if(!raw.trim())continue
  const heading=headingOf(raw),list=/^([ \t]*)(?:[-+*]|\d+[.)])\s+(.+?)\s*$/.exec(raw)
  if(!heading&&!list)throw Error('Markdown 仅支持标题和缩进列表；正文、表格及代码块请先整理为大纲')
  if(heading){const level=heading.level,label=heading.label
   if(!root&&level===1&&!sharedTopLevel){root=add(label);headingStack=[{level,id:root}];continue}
   if(!root){root=add(fallback);headingStack=[{level:0,id:root}]}
   while(headingStack.length>1&&headingStack[headingStack.length-1].level>=level)headingStack.pop()
   const id=add(label,headingStack[headingStack.length-1].id);headingStack.push({level,id});listStack=[]
  }else if(list){if(!root){root=add(fallback);headingStack=[{level:0,id:root}]}
   const indent=indentColumns(list[1]);while(listStack.length&&listStack[listStack.length-1].indent>=indent)listStack.pop()
   const id=add(list[2],listStack.at(-1)?.id??headingStack.at(-1)!.id);listStack.push({indent,id})
  }
 }
 if(!root)throw Error('Markdown 大纲为空')
 const warnings:string[]=[]
 if(!topLevel)warnings.push('未含一级标题，已用文件名作为根主题')
 else if(topLevel>1)warnings.push(`含 ${topLevel} 个一级标题，已用文件名作为根主题，各一级标题保持同级`)
 if(inline)warnings.push(`${inline} 处行内格式（链接/图片/粗斜体/代码）不生效，标记将显示为普通文字`)
 if(tasks)warnings.push(`${tasks} 处任务勾选状态不保留`)
 return {content:{schemaVersion:1,id:'markdown_'+digest.slice(0,40),title:nodes[0].label.slice(0,160),kind:'mindmap',nodes,edges:[],lanes:[],phases:[],groups:[]},warnings}
}
