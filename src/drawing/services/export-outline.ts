import type {DiagramContent,DiagramNode} from '../core/model'

function normalizedLabel(node:DiagramNode):string{
 if(typeof node.label!=='string')throw Error(`主题 ${node.id} 的标题无效`)
 const label=node.label.replace(/\s+/g,' ').trim()
 if(!label)throw Error(`主题 ${node.id} 的标题为空`)
 if(label.length>500)throw Error(`主题 ${node.id} 的标题超过 500 字，无法重新导入 Markdown`)
 return label
}

function protectClosingHashes(label:string):string{
 const closing=/([ \t])(\\*)(#+)$/.exec(label)
 if(!closing)return label
 return label.slice(0,closing.index+1)+'\\'.repeat(closing[2].length*2+1)+closing[3]
}

export function mindmapMarkdown(content:DiagramContent):string{
 if(!content||typeof content!=='object'||content.kind!=='mindmap')throw Error('图形类型不是思维导图，无法导出 Markdown 大纲')
 if(!Array.isArray(content.nodes))throw Error('思维导图节点无效')
 const topics:DiagramNode[]=[],ids=new Set<string>()
 for(const node of content.nodes){
  if(!node||typeof node.id!=='string'||!node.id||ids.has(node.id))throw Error('节点 ID 缺失或重复')
  ids.add(node.id)
  if(node.kind==='note')continue
  if(node.kind!=='topic')throw Error(`节点 ${node.id} 不是思维导图主题`)
  topics.push(node)
 }
 if(!topics.length)throw Error('思维导图没有可导出的主题')
 if(topics.length>500)throw Error('思维导图主题超过 500 项，无法重新导入 Markdown')
 const byId=new Map<string,DiagramNode>()
 for(const node of topics)byId.set(node.id,node)
 for(const node of topics)if(node.parentId&&!byId.has(node.parentId))throw Error(`主题 ${node.id} 孤立：父主题不存在或是说明文字`)
 for(const node of topics){
  const seen=new Set<string>()
  let current:DiagramNode|undefined=node
  while(current){
   if(seen.has(current.id))throw Error('思维导图存在循环父主题')
   seen.add(current.id)
   current=current.parentId?byId.get(current.parentId):undefined
  }
 }
 const roots=topics.filter(node=>!node.parentId)
 if(!roots.length)throw Error('思维导图缺少根主题')
 if(roots.length>1)throw Error('思维导图多根，无法导出单一大纲')
 const children=new Map<string,DiagramNode[]>()
 for(const node of topics){
  if(!node.parentId)continue
  const siblings=children.get(node.parentId)??[]
  siblings.push(node)
  children.set(node.parentId,siblings)
 }
 const lines=['# '+protectClosingHashes(normalizedLabel(roots[0]))]
 const visit=(node:DiagramNode,indent:number)=>{
  for(const child of children.get(node.id)??[]){
   lines.push('  '.repeat(indent)+'- '+normalizedLabel(child))
   visit(child,indent+1)
  }
 }
 visit(roots[0],0)
 return lines.join('\n')
}
