<script setup lang="ts">
import {computed,nextTick,onMounted,ref,watch} from 'vue'
import type {DiagramContent,DiagramNode} from '../core/model'
import Icon from './Icon.vue'
const props=defineProps<{content:DiagramContent;active:string;disabled:boolean;readOnly:boolean}>()
const emit=defineEmits<{close:[];select:[id:string];insert:[mode:'sibling'|'child'];properties:[]}>()
const query=ref(''),input=ref<HTMLInputElement>(),list=ref<HTMLElement>(),collapsed=ref(new Set<string>())
const topicTree=computed(()=>props.content.kind==='mindmap')
const rows=computed(()=>{
  const children=new Map<string,DiagramNode[]>()
  const matches=query.value.trim().toLocaleLowerCase()
  const result:Array<{node:DiagramNode;depth:number;hasChildren:boolean}>=[]
  for(const node of props.content.nodes){
    const parent=topicTree.value&&node.parentId||''
    if(!children.has(parent))children.set(parent,[])
    children.get(parent)!.push(node)
  }
  const stack=(children.get('')??[]).map(node=>({node,depth:0})).reverse()
  while(stack.length){
    const row=stack.pop()!,node=row.node,sub=children.get(node.id)??[]
    if(!matches||[node.label,node.description,node.technology,...(node.items??[])].some(s=>s?.toLocaleLowerCase().includes(matches))){
      result.push({...row,hasChildren:sub.length>0})
    }
    if(matches||!collapsed.value.has(node.id)){
      for(let i=sub.length-1;i>=0;i--)stack.push({node:sub[i],depth:row.depth+1})
    }
  }
  return result
})
function toggle(id:string){
  const set=collapsed.value
  if(set.has(id))set.delete(id)
  else set.add(id)
}
function jump(id?:string){if(id&&!props.disabled)emit('select',id)}
watch(()=>props.active,async id=>{
  let n=props.content.nodes.find(n=>n.id===id)
  while(n?.parentId){
    const parentId=n.parentId
    collapsed.value.delete(parentId)
    n=props.content.nodes.find(x=>x.id===parentId)
  }
  await nextTick()
  list.value?.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'})
})
onMounted(()=>input.value?.focus())
</script>

<template>
  <aside class="studio-inspector diagram-outline" aria-label="图形大纲" @keydown.esc="emit('close')">
    <div class="studio-inspector-heading"><strong>大纲 · {{content.nodes.length}}</strong><button class="studio-icon" aria-label="关闭大纲" @click="emit('close')"><Icon name="close" :size="16"/></button></div>
    <div class="outline-search"><Icon name="search" :size="16"/><input ref="input" v-model="query" aria-label="查找节点" placeholder="查找节点" @keydown.enter.prevent="jump(rows[0]?.node.id)"/></div>
    <div ref="list" class="outline-list">
      <p v-if="!rows.length">未找到匹配的节点</p>
      <div v-for="{node,depth,hasChildren} in rows" :key="node.id" :style="{paddingLeft:Math.min(depth,7)*14+'px'}" :aria-current="active===node.id" class="outline-row">
        <button v-if="hasChildren&&!query" class="outline-expand" :aria-expanded="!collapsed.has(node.id)" :aria-label="(collapsed.has(node.id)?'展开':'折叠')+node.label" @click="toggle(node.id)"><Icon name="chevron" :size="14"/></button>
        <span v-else class="outline-dot" aria-hidden="true"/>
        <button class="outline-item" :title="node.label" :disabled="disabled" @click="jump(node.id)" @dblclick="emit('properties')">
          <span>{{node.label||'未命名'}}</span>
        </button>
      </div>
    </div>
    <div v-if="!readOnly" class="outline-actions">
      <button v-if="topicTree" class="studio-secondary" :disabled="disabled||!active" @click="emit('insert','child')">子主题</button>
      <button v-if="topicTree" class="studio-secondary" :disabled="disabled||!active" @click="emit('insert','sibling')">同级主题</button>
      <button class="studio-text-btn" :disabled="disabled||!active" @click="emit('properties')">属性</button>
    </div>
  </aside>
</template>

<style scoped>
.diagram-outline{display:flex;flex-direction:column;min-height:0;color:var(--ui-text)}
.outline-search{margin:14px;display:flex;gap:8px;align-items:center;border-radius:9px;color:var(--ui-muted);background:var(--ui-input);border:1px solid var(--ui-border);padding:7px 10px}
.outline-search input{min-width:0;flex:1;background:transparent;border:0;outline:none!important}
.outline-search:focus-within{border-color:var(--ui-accent)}
.outline-list{padding:0 9px 18px;min-height:0;flex:1;overflow:auto}
.outline-list p{padding-left:12px;color:var(--ui-muted)}
.outline-row{display:flex;align-items:center;border-radius:7px;min-height:34px;scroll-margin:18px}
.outline-row:hover{background:var(--ui-hover)}
.outline-row[aria-current=true]{background:var(--ui-active);color:var(--ui-accent);font-weight:600}
.outline-row .outline-item{justify-content:flex-start;flex:1;min-width:0;text-align:left;padding:8px 6px 8px 0}
.outline-item span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.outline-expand{width:24px;height:28px;flex-shrink:0;color:var(--ui-muted)}
.outline-expand[aria-expanded=false] svg{transform:rotate(-90deg)}
.outline-dot{width:5px;height:5px;background:currentColor;opacity:.36;margin:0 9px 0 10px;border-radius:50%}
.outline-actions{padding:12px 8px;display:flex;gap:4px;border-top:1px solid var(--ui-border);justify-content:center}
</style>
