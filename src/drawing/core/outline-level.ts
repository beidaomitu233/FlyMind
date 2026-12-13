import {mindmapReparentError,type DiagramContent,type DiagramNode} from './model'

function validTopicChain(nodes:Map<string,DiagramNode>,node:DiagramNode,rootId:string):boolean{
 const seen=new Set<string>([node.id])
 let current=node
 while(current.parentId){
  const parentId=current.parentId
  const parent=nodes.get(parentId)
  if(!parent||parent.kind!=='topic'||seen.has(parent.id))return false
  seen.add(parent.id)
  current=parent
 }
 return current.id===rootId
}

export function outlineLevelTarget(content:Pick<DiagramContent,'kind'|'nodes'>,id:string,outdent:boolean):string|undefined{
 if(content.kind!=='mindmap')return undefined
 const nodeIndex=content.nodes.findIndex(n=>n.id===id)
 const node=nodeIndex>=0?content.nodes[nodeIndex]:undefined
 if(!node||node.kind!=='topic')return undefined
 const parentId=node.parentId
 if(!parentId)return undefined
 const nodes=new Map<string,DiagramNode>()
 for(const n of content.nodes)nodes.set(n.id,n)
 const roots=content.nodes.filter(n=>n.kind!=='note'&&!n.parentId)
 if(roots.length!==1||roots[0].kind!=='topic')return undefined
 if(!validTopicChain(nodes,node,roots[0].id))return undefined
 if(outdent){
  const targetId=nodes.get(parentId)?.parentId
  if(!targetId)return undefined
  return mindmapReparentError(content,id,targetId)===undefined?targetId:undefined
 }
 for(let index=nodeIndex-1;index>=0;index--){
  const candidate=content.nodes[index]
  if(candidate.kind!=='topic'||candidate.parentId!==parentId)continue
  return mindmapReparentError(content,id,candidate.id)===undefined?candidate.id:undefined
 }
 return undefined
}
