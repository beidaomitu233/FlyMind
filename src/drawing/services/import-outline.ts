import type {DiagramContent,DiagramNode} from '../core/model'
import {Unzip,UnzipInflate} from 'fflate'

/** Read only modern XMind content.json, with a bounded incremental expansion. */
export function xmindOutline(bytes:Uint8Array,digest:string):DiagramContent{
 let found=0,entries=0,size=0,complete=false;const chunks:Uint8Array[]=[]
 const unzip=new Unzip(file=>{
  if(++entries>500)throw Error('XMind 文件包含过多条目')
  if(file.name!=='content.json')return
  if(++found>1||file.originalSize!==undefined&&file.originalSize>4_000_000)throw Error('XMind 内容重复或超过展开预算')
  file.ondata=(error,data,final)=>{if(error)throw error;size+=data.length;if(size>4_000_000)throw Error('XMind 内容超过展开预算');chunks.push(data);if(final)complete=true};file.start()
 });unzip.register(UnzipInflate)
 for(let i=0;i<bytes.length;i+=4096)unzip.push(bytes.subarray(i,i+4096),i+4096>=bytes.length)
 if(found!==1||!complete)throw Error('仅支持含 content.json 的单张新版 XMind 文件')
 const data=new Uint8Array(size);let pos=0;for(const chunk of chunks){data.set(chunk,pos);pos+=chunk.length}
 let sheets:any;try{sheets=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}catch{throw Error('XMind 内容不是有效的 UTF-8 JSON')}
 if(!Array.isArray(sheets)||sheets.length!==1||!sheets[0]?.rootTopic)throw Error('仅支持单张 XMind 图')
 const nodes:DiagramNode[]=[]
 function visit(topic:any,parentId?:string,depth=0){
  if(depth>128||!topic||typeof topic!=='object'||typeof topic.title!=='string'||!topic.title.trim()||topic.title.length>500||nodes.length>=500)throw Error('XMind 主题无效、层级过深或超过 500 项')
  const id='topic_'+nodes.length;nodes.push({id,label:topic.title.trim(),kind:'topic',...(parentId?{parentId}:{})})
  const attached=topic.children?.attached??[];if(!Array.isArray(attached))throw Error('XMind 子主题格式无效')
  for(const child of attached)visit(child,id,depth+1)
 }
 visit(sheets[0].rootTopic)
 return {schemaVersion:1,id:'xmind_'+digest.slice(0,40),title:nodes[0].label.slice(0,160),kind:'mindmap',nodes,edges:[],lanes:[],phases:[],groups:[]}
}

/** Import headings and nested list items as editable topics, without guessing prose structure. */
export function markdownOutline(text:string,filename:string,digest:string):DiagramContent{
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/),nodes:DiagramNode[]=[]
 const fallback=filename.replace(/\.(md|markdown)$/i,'').trim().slice(0,160)||'导入大纲'
 let root='',headingStack:Array<{level:number;id:string}>=[],listStack:Array<{indent:number;id:string}>=[]
 const add=(label:string,parentId?:string)=>{if(!label.trim()||label.length>500||nodes.length>=500)throw Error('大纲主题须为 1–500 字，最多 500 项');const id='topic_'+nodes.length;nodes.push({id,label:label.trim(),kind:'topic',...(parentId?{parentId}:{})});return id}
 for(const raw of lines){
  if(!raw.trim())continue
  const heading=/^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw),list=/^( *)(?:[-+*]|\d+[.)])\s+(.+?)\s*$/.exec(raw)
  if(!heading&&!list)throw Error('Markdown 仅支持标题和缩进列表；正文、表格及代码块请先整理为大纲')
  if(heading){const level=heading[1].length,label=heading[2];if(!root&&level===1){root=add(label);headingStack=[{level,id:root}];continue}
   if(!root){root=add(fallback);headingStack=[{level:0,id:root}]}
   while(headingStack.length>1&&headingStack[headingStack.length-1].level>=level)headingStack.pop()
   const id=add(label,headingStack[headingStack.length-1].id);headingStack.push({level,id});listStack=[]
  }else if(list){if(!root){root=add(fallback);headingStack=[{level:0,id:root}]}
   const indent=list[1].length;while(listStack.length&&listStack[listStack.length-1].indent>=indent)listStack.pop()
   const id=add(list[2],listStack.at(-1)?.id??headingStack.at(-1)!.id);listStack.push({indent,id})
  }
 }
 if(!root)throw Error('Markdown 大纲为空')
 return {schemaVersion:1,id:'markdown_'+digest.slice(0,40),title:nodes[0].label.slice(0,160),kind:'mindmap',nodes,edges:[],lanes:[],phases:[],groups:[]}
}
