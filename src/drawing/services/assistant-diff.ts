import type {DiagramContent,DiagramEdge,DiagramNode} from '../core/model'
import {canonicalContentJson} from '../engine/content-hash'

export type AssistantChange={tone:'create'|'add'|'change'|'remove'|'structure';text:string}

const nodeKindNames:Record<string,string>={task:'操作步骤',decision:'判断',start:'开始',end:'结束',module:'模块',topic:'主题',card:'卡片',note:'说明'}
const diagramKindNames:Record<string,string>={flowchart:'流程图',swimlane:'泳道图',architecture:'架构图',mindmap:'思维导图',technical:'技术架构图',dataflow:'数据流图'}
const stable=(value:unknown)=>value===undefined?'undefined':canonicalContentJson(value as DiagramContent)
const same=(before:unknown,after:unknown)=>stable(before)===stable(after)
const clip=(value:string,max=28)=>value.length>max?value.slice(0,max-1)+'…':value
const quote=(value:string|undefined)=>value===undefined?'空':'“'+clip(value)+'”'
const move=(before:string|undefined,after:string|undefined)=>quote(before)+' → '+quote(after)

function nodeName(content:DiagramContent,id:string|undefined){
  if(!id)return undefined
  return content.nodes.find(node=>node.id===id)?.label??id
}
function containerName(content:DiagramContent,collection:'lanes'|'phases'|'groups',id:string|undefined){
  if(!id)return undefined
  return content[collection].find(item=>item.id===id)?.label??id
}
function edgeName(content:DiagramContent,edge:DiagramEdge){
  return (nodeName(content,edge.source)??edge.source)+' → '+(nodeName(content,edge.target)??edge.target)
}
function nodeContext(content:DiagramContent,node:DiagramNode){
  const parts:string[]=[]
  if(node.parentId)parts.push('父主题“'+clip(nodeName(content,node.parentId)??node.parentId)+'”')
  if(node.laneId)parts.push('泳道“'+clip(containerName(content,'lanes',node.laneId)??node.laneId)+'”')
  if(node.phaseId)parts.push('阶段“'+clip(containerName(content,'phases',node.phaseId)??node.phaseId)+'”')
  if(node.groupId)parts.push('分层“'+clip(containerName(content,'groups',node.groupId)??node.groupId)+'”')
  return parts.length?'（'+parts.join('，')+'）':''
}
function nodeChange(before:DiagramNode,after:DiagramNode,base:DiagramContent,next:DiagramContent){
  const details:string[]=[]
  if(before.label!==after.label)details.push('文字 '+move(before.label,after.label))
  if(before.kind!==after.kind)details.push('类型 '+move(nodeKindNames[before.kind]??before.kind,nodeKindNames[after.kind]??after.kind))
  for(const key of ['laneId','phaseId','groupId','parentId'] as const){
    if(same(before[key],after[key]))continue
    const collection=key==='laneId'?'lanes':key==='phaseId'?'phases':key==='groupId'?'groups':undefined
    const label=key==='laneId'?'泳道':key==='phaseId'?'阶段':key==='groupId'?'分层':'父主题'
    const prior=collection?containerName(base,collection,before[key]):nodeName(base,before[key])
    const following=collection?containerName(next,collection,after[key]):nodeName(next,after[key])
    details.push(label+' '+move(prior,following))
  }
  if(before.technology!==after.technology)details.push('技术标识 '+move(before.technology,after.technology))
  if(before.color!==after.color)details.push('颜色已调整')
  if(!same(before.description,after.description))details.push('备注已更新')
  if(!same(before.items,after.items))details.push('条目已更新')
  if(!same(before.badge,after.badge))details.push('标记 '+move(before.badge,after.badge))
  return '修改节点“'+clip(before.label)+'”：'+(details.length?details.join('；'):'属性已调整')
}
function edgeChange(before:DiagramEdge,after:DiagramEdge,base:DiagramContent,next:DiagramContent){
  const details:string[]=[]
  if(before.source!==after.source)details.push('起点 '+move(nodeName(base,before.source),nodeName(next,after.source)))
  if(before.target!==after.target)details.push('终点 '+move(nodeName(base,before.target),nodeName(next,after.target)))
  if(before.label!==after.label)details.push('文字 '+move(before.label,after.label))
  if(before.kind!==after.kind)details.push('类型 '+move(before.kind==='feedback'?'反馈':before.kind==='flow'?'流向':undefined,after.kind==='feedback'?'反馈':after.kind==='flow'?'流向':undefined))
  return '修改连线“'+clip(edgeName(base,before))+'”：'+(details.length?details.join('；'):'属性已调整')
}
function compareNodes(before:DiagramContent,after:DiagramContent,rows:AssistantChange[]){
  const prior=new Map(before.nodes.map(node=>[node.id,node])),following=new Map(after.nodes.map(node=>[node.id,node]))
  for(const node of after.nodes){
    const old=prior.get(node.id)
    if(!old)rows.push({tone:'add',text:'新增节点“'+clip(node.label)+'”'+nodeContext(after,node)})
    else if(!same(old,node))rows.push({tone:'change',text:nodeChange(old,node,before,after)})
  }
  for(const node of before.nodes)if(!following.has(node.id))rows.push({tone:'remove',text:'删除节点“'+clip(node.label)+'”'})
}
function compareEdges(before:DiagramContent,after:DiagramContent,rows:AssistantChange[]){
  const prior=new Map(before.edges.map(edge=>[edge.id,edge])),following=new Map(after.edges.map(edge=>[edge.id,edge]))
  for(const edge of after.edges){
    const old=prior.get(edge.id)
    if(!old)rows.push({tone:'add',text:'新增连线“'+clip(edgeName(after,edge))+'”'+(edge.label?'，文字“'+clip(edge.label)+'”':'')})
    else if(!same(old,edge))rows.push({tone:'change',text:edgeChange(old,edge,before,after)})
  }
  for(const edge of before.edges)if(!following.has(edge.id))rows.push({tone:'remove',text:'删除连线“'+clip(edgeName(before,edge))+'”'+(edge.label?'，原文字“'+clip(edge.label)+'”':'')})
}
function compareContainers(before:DiagramContent,after:DiagramContent,rows:AssistantChange[]){
  for(const collection of ['lanes','phases','groups'] as const){
    const label=collection==='lanes'?'泳道':collection==='phases'?'阶段':'分层'
    const prior=new Map(before[collection].map(item=>[item.id,item])),following=new Map(after[collection].map(item=>[item.id,item]))
    for(const item of after[collection]){
      const old=prior.get(item.id)
      if(!old)rows.push({tone:'add',text:'新增'+label+'“'+clip(item.label)+'”'})
      else if(!same(old,item))rows.push({tone:'change',text:'修改'+label+'“'+clip(old.label)+'”'+(old.label!==item.label?'：文字 '+move(old.label,item.label):'：属性已调整')})
    }
    for(const item of before[collection])if(!following.has(item.id))rows.push({tone:'remove',text:'删除'+label+'“'+clip(item.label)+'”'})
    const beforeOrder=before[collection].map(item=>item.id).filter(id=>following.has(id)),afterOrder=after[collection].map(item=>item.id).filter(id=>prior.has(id))
    if(!same(beforeOrder,afterOrder))rows.push({tone:'structure',text:label+'顺序已调整'})
  }
}

/** Human-readable net business diff used by the confirmation dialog. The
 * server remains authoritative; this list never decides whether a proposal may
 * be applied. */
export function describeAssistantChanges(before:DiagramContent|undefined,after:DiagramContent):AssistantChange[]{
  if(!before){
    const containers=[after.lanes.length?after.lanes.length+' 条泳道':'',after.phases.length?after.phases.length+' 个阶段':'',after.groups.length?after.groups.length+' 个分层':''].filter(Boolean)
    return [{tone:'create',text:'创建《'+clip(after.title,48)+'》：'+after.nodes.length+' 个节点、'+after.edges.length+' 条连线'+(containers.length?'，'+containers.join('、'):'')}]
  }
  const rows:AssistantChange[]=[]
  if(before.title!==after.title)rows.push({tone:'change',text:'标题 '+move(before.title,after.title)})
  if(before.kind!==after.kind)rows.push({tone:'structure',text:'图形类型 '+move(diagramKindNames[before.kind]??before.kind,diagramKindNames[after.kind]??after.kind)})
  compareNodes(before,after,rows)
  compareEdges(before,after,rows)
  compareContainers(before,after,rows)
  return rows.length?rows:[{tone:'structure',text:'业务内容无可见文字差异，请核对画布'}]
}
