<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {mindmapReparentError,type DiagramContent,type DiagramNode,type MindmapReparentError} from '../core/model'
import {outlineLevelTarget} from '../core/outline-level'
import Icon from './Icon.vue'
const props=defineProps<{content:DiagramContent;active:string;disabled:boolean;readOnly:boolean;collapsedIds?:string[]}>()
const emit=defineEmits<{close:[];select:[id:string];insert:[mode:'sibling'|'child'];properties:[];rename:[id:string,label:string];reparent:[id:string,parentId:string];toggleBranch:[id:string]}>()
const query=ref(''),input=ref<HTMLInputElement>(),list=ref<HTMLElement>(),localCollapsed=ref(new Set<string>())
const dragId=ref(''),dropTarget=ref(''),dropFeedback=ref('')
let dropFeedbackTimer:ReturnType<typeof setTimeout>|undefined
function setDropFeedback(text:string,timeout=3200){
  clearTimeout(dropFeedbackTimer)
  dropFeedback.value=text
  if(text)dropFeedbackTimer=setTimeout(()=>{if(dropFeedback.value===text)dropFeedback.value=''},timeout)
}
const editingId=ref(''),renameDraft=ref('')
const topicTree=computed(()=>props.content.kind==='mindmap')
const collapsed=computed(()=>topicTree.value?new Set(props.collapsedIds??[]):localCollapsed.value)
type OutlineRow={node:DiagramNode;depth:number;hasChildren:boolean;descendants:number}
const rows=computed(()=>{
  const children=new Map<string,DiagramNode[]>()
  const matches=query.value.trim().toLocaleLowerCase()
  const result:OutlineRow[]=[]
  for(const node of props.content.nodes){
    const parent=topicTree.value&&node.parentId||''
    if(!children.has(parent))children.set(parent,[])
    children.get(parent)!.push(node)
  }
  const counts=new Map<string,number>()
  const countDescendants=(id:string,visiting=new Set<string>()):number=>{
    if(counts.has(id))return counts.get(id)!
    if(visiting.has(id))return 0
    visiting.add(id)
    const sub=children.get(id)??[]
    const value=sub.length+sub.reduce((sum,node)=>sum+countDescendants(node.id,visiting),0)
    visiting.delete(id);counts.set(id,value);return value
  }
  const stack=(children.get('')??[]).map(node=>({node,depth:0})).reverse()
  while(stack.length){
    const row=stack.pop()!,node=row.node,sub=children.get(node.id)??[]
    if(!matches||[node.label,node.description,node.technology,...(node.items??[])].some(s=>s?.toLocaleLowerCase().includes(matches))){
      result.push({...row,hasChildren:sub.length>0,descendants:countDescendants(node.id)})
    }
    if(matches||!collapsed.value.has(node.id)){
      for(let i=sub.length-1;i>=0;i--)stack.push({node:sub[i],depth:row.depth+1})
    }
  }
  return result
})
function toggle(id:string){
  if(topicTree.value){
    if(!props.disabled&&!props.readOnly)emit('toggleBranch',id)
    return
  }
  const set=localCollapsed.value
  if(set.has(id))set.delete(id)
  else set.add(id)
}
function rowElement(id:string){
  const elements=list.value?.querySelectorAll<HTMLElement>('.outline-row')
  if(!elements)return
  for(const row of elements)if(row.dataset.nodeId===id)return row
}
function restoreSelectionFocus(active:HTMLElement){
  const container=active.closest('.diagram-outline')
  const restore=()=>{
    if(!container||!active.isConnected||!container.contains(active))return
    const current=document.activeElement
    if(current instanceof Node&&container.contains(current))return
    active.focus({preventScroll:true})
  }
  if(document.activeElement!==active)restore()
  void nextTick(restore)
}
function selectKeepingFocus(id:string){
  const active=document.activeElement
  const inside=active instanceof HTMLElement&&!!active.closest('.diagram-outline')
  emit('select',id)
  if(inside)restoreSelectionFocus(active)
}
function jump(id?:string){if(id&&!props.disabled)selectKeepingFocus(id)}
function focusRow(id:string,select=true){
  const row=rowElement(id)
  if(!row)return false
  row.focus({preventScroll:true})
  row.scrollIntoView({block:'nearest'})
  if(select&&!props.disabled)selectKeepingFocus(id)
  return true
}
function visibleIndex(id:string){return rows.value.findIndex(row=>row.node.id===id)}
function moveRowFocus(id:string,key:'ArrowUp'|'ArrowDown'|'Home'|'End'){
  const count=rows.value.length
  if(!count)return
  const current=visibleIndex(id)
  let next=current
  if(key==='Home')next=0
  else if(key==='End')next=count-1
  else{
    const delta=key==='ArrowDown'?1:-1,activeIndex=visibleIndex(props.active)
    const base=current>=0?current:activeIndex>=0?activeIndex:delta>0?-1:count
    next=Math.max(0,Math.min(count-1,base+delta))
  }
  const target=rows.value[next]
  if(target)focusRow(target.node.id)
}
function visibleRow(id:string){return rows.value.find(row=>row.node.id===id)}
function firstVisibleChild(id:string){return rows.value.find(row=>row.node.parentId===id)}
function mindmapHorizontal(node:DiagramNode,hasChildren:boolean,key:'ArrowLeft'|'ArrowRight'){
  const filtering=!!query.value.trim(),isCollapsed=collapsed.value.has(node.id),canToggle=!filtering&&hasChildren&&!props.disabled&&!props.readOnly
  if(key==='ArrowLeft'){
    if(canToggle&&!isCollapsed){toggle(node.id);return true}
    if(!node.parentId)return false
    const parent=visibleRow(node.parentId)
    return !!parent&&focusRow(parent.node.id)
  }
  if(canToggle&&isCollapsed){toggle(node.id);return true}
  const child=firstVisibleChild(node.id)
  return !!child&&focusRow(child.node.id)
}
function rowKeydown(node:DiagramNode,hasChildren:boolean,event:KeyboardEvent){
  if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return
  if(event.shiftKey&&event.key!=='Tab')return
  if(event.target instanceof Element&&event.target.closest('.outline-rename'))return
  if(event.key==='Tab'){
    if(!topicTree.value||query.value.trim()||props.disabled||props.readOnly||event.target!==event.currentTarget)return
    const targetId=outlineLevelTarget(props.content,node.id,event.shiftKey)
    if(!targetId)return
    event.preventDefault();event.stopPropagation()
    if(collapsed.value.has(targetId)){setDropFeedback('先展开目标主题再调整层级');return}
    selectKeepingFocus(node.id)
    emit('reparent',node.id,targetId)
    void nextTick(()=>rowElement(node.id)?.focus({preventScroll:true}))
    return
  }
  if(['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
    event.preventDefault();event.stopPropagation()
    moveRowFocus(node.id,event.key as 'ArrowUp'|'ArrowDown'|'Home'|'End')
    return
  }
  if(topicTree.value&&['ArrowLeft','ArrowRight'].includes(event.key)){
    if(mindmapHorizontal(node,hasChildren,event.key as 'ArrowLeft'|'ArrowRight')){event.preventDefault();event.stopPropagation()}
    return
  }
  if(event.key==='F2'&&topicTree.value&&!editingId.value&&!props.disabled&&!props.readOnly){event.preventDefault();event.stopPropagation();startRename(node)}
}
function clearQueryKeepingFocus(){
  const active=document.activeElement,row=active instanceof HTMLElement?active.closest('.outline-row'):null
  const id=row instanceof HTMLElement?row.dataset.nodeId??'':''
  query.value=''
  if(id)void nextTick(()=>{
    const current=document.activeElement
    if(current instanceof Node&&list.value?.contains(current))return
    const target=rowElement(id)
    if(target)target.focus({preventScroll:true})
    else input.value?.focus()
  })
}
function searchKeydown(event:KeyboardEvent){
  if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return
  if(event.key==='ArrowDown'){
    event.preventDefault()
    const first=rows.value[0]
    if(first)focusRow(first.node.id)
    return
  }
  if(event.key==='Enter'){
    if(event.isComposing)return
    event.preventDefault()
    jump(rows.value[0]?.node.id)
    return
  }
  if(event.key==='Escape'){
    if(event.isComposing)return
    event.preventDefault();event.stopPropagation()
    if(query.value)clearQueryKeepingFocus()
    else emit('close')
  }
}
function panelEscape(event:KeyboardEvent){
  if(event.isComposing)return
  event.preventDefault();event.stopPropagation()
  if(editingId.value){cancelRename(true);return}
  if(query.value)clearQueryKeepingFocus()
  else emit('close')
}
function startRename(node:DiagramNode){
  if(!topicTree.value||props.disabled||props.readOnly)return
  editingId.value=node.id;renameDraft.value=node.label
  void nextTick(()=>{
    const field=list.value?.querySelector<HTMLInputElement>('.outline-rename')
    field?.focus();field?.select()
  })
}
function restoreRowFocus(id:string){void nextTick(()=>{
  const row=rowElement(id)
  if(row)row.focus({preventScroll:true})
  else input.value?.focus()
})}
function cancelRename(restore=false){
  const id=editingId.value
  editingId.value='';renameDraft.value=''
  if(restore&&id)restoreRowFocus(id)
}
function commitRename(restore=false){
  const id=editingId.value,node=props.content.nodes.find(n=>n.id===id),label=renameDraft.value.trim()
  cancelRename()
  if(node&&label&&label!==node.label){selectKeepingFocus(id);emit('rename',id,label)}
  if(restore&&id)restoreRowFocus(id)
}
function renameKeydown(event:KeyboardEvent){
  if(event.key==='Enter'&&!event.isComposing){event.preventDefault();event.stopPropagation();commitRename(true)}
  else if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();cancelRename(true)}
}
const reparentMessages:Record<MindmapReparentError,string>={
  NOT_MINDMAP:'只有脑图支持大纲拖拽换父',
  NODE_NOT_FOUND:'拖动的节点已不存在',
  UNSUPPORTED_NODE:'该节点类型不能在大纲中换父',
  ROOT_TOPIC:'中心主题不能换父',
  TARGET_NOT_FOUND:'目标主题已不存在',
  TARGET_NOT_TOPIC:'说明文字不能作为父主题',
  SELF:'不能移动到自身',
  DESCENDANT:'不能移动到自己的后代下'
}
function reparentProblem(id:string,targetId:string){
  const code=mindmapReparentError(props.content,id,targetId)
  return code?reparentMessages[code]:''
}
function dragTransfer(event:DragEvent){return event.dataTransfer?.getData('application/x-flymind-node')||event.dataTransfer?.getData('text/plain')||dragId.value}
function canDragNode(node:DiagramNode){return topicTree.value&&node.kind==='topic'&&!!node.parentId&&!props.disabled&&!props.readOnly&&!editingId.value}
function dragStart(node:DiagramNode,event:DragEvent){
  if(!canDragNode(node)){event.preventDefault();return}
  dragId.value=node.id;setDropFeedback('')
  event.dataTransfer?.setData('application/x-flymind-node',node.id)
  event.dataTransfer?.setData('text/plain',node.id)
  if(event.dataTransfer)event.dataTransfer.effectAllowed='move'
}
function dragOver(node:DiagramNode,event:DragEvent){
  const id=dragTransfer(event)
  if(!id)return
  const problem=reparentProblem(id,node.id)
  if(problem){
    dropTarget.value='';setDropFeedback(problem)
    if(event.dataTransfer)event.dataTransfer.dropEffect='none'
    return
  }
  event.preventDefault()
  dropTarget.value=node.id;setDropFeedback(`移动到“${node.label||'未命名'}”下`,1600)
  if(event.dataTransfer)event.dataTransfer.dropEffect='move'
}
function drop(node:DiagramNode,event:DragEvent){
  const id=dragTransfer(event)
  if(!id)return
  const problem=reparentProblem(id,node.id)
  if(problem){setDropFeedback(problem);return}
  event.preventDefault()
  emit('select',id);emit('reparent',id,node.id)
  setDropFeedback('正在移动分支…',5000)
}
function dragLeave(node:DiagramNode){if(dropTarget.value===node.id)dropTarget.value=''}
function dragEnd(){dragId.value='';dropTarget.value=''}
watch(()=>props.active,async id=>{
  let n=props.content.nodes.find(n=>n.id===id)
  while(n?.parentId){
    const parentId=n.parentId
    if(!topicTree.value)localCollapsed.value.delete(parentId)
    n=props.content.nodes.find(x=>x.id===parentId)
  }
  await nextTick()
  list.value?.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'})
})
onMounted(()=>input.value?.focus())
onBeforeUnmount(()=>clearTimeout(dropFeedbackTimer))
</script>

<template>
  <aside class="studio-inspector diagram-outline" aria-label="图形大纲" @keydown.esc="panelEscape">
    <div class="studio-inspector-heading"><strong>大纲 · {{content.nodes.length}}</strong><button class="studio-icon" aria-label="关闭大纲" @click="emit('close')"><Icon name="close" :size="16"/></button></div>
    <div class="outline-search"><Icon name="search" :size="16"/><input ref="input" v-model="query" aria-label="查找节点" placeholder="查找节点" @keydown="searchKeydown"/></div>
    <p v-if="topicTree&&!readOnly" class="outline-hint">F2/双击改名；Tab 缩进，Shift+Tab 提升；拖动换父，方向键导航。</p>
    <div ref="list" class="outline-list">
      <p v-if="!rows.length">未找到匹配的节点</p>
      <div v-for="{node,depth,hasChildren,descendants} in rows" :key="node.id" :style="{paddingLeft:Math.min(depth,7)*14+'px'}" :aria-current="active===node.id" :data-node-id="node.id" tabindex="-1" class="outline-row" :class="{'outline-drop-target':dropTarget===node.id,'outline-dragging':dragId===node.id}" :draggable="canDragNode(node)" @keydown="rowKeydown(node,hasChildren,$event)" @dragstart="dragStart(node,$event)" @dragover="dragOver(node,$event)" @drop="drop(node,$event)" @dragleave="dragLeave(node)" @dragend="dragEnd">
        <button v-if="hasChildren&&!query" class="outline-expand" :disabled="topicTree&&(disabled||readOnly)" :aria-expanded="!collapsed.has(node.id)" :aria-label="(collapsed.has(node.id)?'展开':'折叠')+node.label" @click="toggle(node.id)"><Icon name="chevron" :size="14"/></button>
        <span v-else class="outline-dot" aria-hidden="true"/>
        <input v-if="editingId===node.id" v-model="renameDraft" class="outline-rename" maxlength="500" aria-label="重命名大纲节点" @keydown="renameKeydown" @blur="commitRename()" @click.stop @dragstart.stop/>
        <button v-else class="outline-item" :title="topicTree?node.label+'（双击改名，拖拽换父）':node.label" :disabled="disabled" @click="jump(node.id)" @dblclick.stop="startRename(node)">
          <span>{{node.label||'未命名'}}</span>
        </button>
        <span v-if="hasChildren&&collapsed.has(node.id)" class="outline-collapsed-count" :title="`已折叠 ${descendants} 个后代`">{{descendants}}</span>
      </div>
    </div>
    <p v-if="dropFeedback" class="outline-drop-feedback" role="status">{{dropFeedback}}</p>
    <div v-if="!readOnly" class="outline-actions">
      <button v-if="topicTree" class="studio-secondary" :disabled="disabled||!active" @click="emit('insert','child')">子主题</button>
      <button v-if="topicTree" class="studio-secondary" :disabled="disabled||!active" @click="emit('insert','sibling')">同级主题</button>
      <button class="studio-text-btn" :disabled="disabled||!active" @click="emit('properties')">属性</button>
    </div>
  </aside>
</template>

<style scoped>
.diagram-outline{display:flex;flex-direction:column;min-height:0;color:var(--ui-text)}
.outline-search{margin:14px 14px 8px;display:flex;gap:8px;align-items:center;border-radius:9px;color:var(--ui-muted);background:var(--ui-input);border:1px solid var(--ui-border);padding:7px 10px}
.outline-search input{min-width:0;flex:1;background:transparent;border:0;outline:none!important}
.outline-search:focus-within{border-color:var(--ui-accent)}
.outline-hint{margin:0 14px 8px;color:var(--ui-muted);font-size:11px;line-height:1.45}
.outline-list{padding:0 9px 12px;min-height:0;flex:1;overflow:auto}
.outline-list p{padding-left:12px;color:var(--ui-muted)}
.outline-row{display:flex;align-items:center;border-radius:7px;min-height:34px;scroll-margin:18px;border:1px solid transparent}
.outline-row:hover{background:var(--ui-hover)}
.outline-row:focus{outline:2px solid var(--ui-accent);outline-offset:1px}
.outline-row[aria-current=true]{background:var(--ui-active);color:var(--ui-accent);font-weight:600}
.outline-row.outline-dragging{opacity:.48}
.outline-row.outline-drop-target{border-color:var(--ui-accent);background:var(--ui-active)}
.outline-row .outline-item{justify-content:flex-start;flex:1;min-width:0;text-align:left;padding:8px 6px 8px 0}
.outline-item span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.outline-expand{width:24px;height:28px;flex-shrink:0;color:var(--ui-muted)}
.outline-expand[aria-expanded=false] svg{transform:rotate(-90deg)}
.outline-expand:disabled{opacity:.35}
.outline-dot{width:5px;height:5px;background:currentColor;opacity:.36;margin:0 9px 0 10px;border-radius:50%}
.outline-rename{flex:1;min-width:0;margin-right:6px;padding:6px 7px;border:1px solid var(--ui-accent);border-radius:6px;background:var(--ui-input);color:var(--ui-text);font:inherit}
.outline-collapsed-count{flex:0 0 auto;min-width:20px;margin-right:6px;padding:1px 5px;border-radius:999px;background:var(--ui-active);color:var(--ui-accent);font-size:11px;text-align:center}
.outline-drop-feedback{margin:0 14px 8px;color:var(--ui-muted);font-size:11px;line-height:1.4}
.outline-actions{padding:12px 8px;display:flex;gap:4px;border-top:1px solid var(--ui-border);justify-content:center}
</style>
