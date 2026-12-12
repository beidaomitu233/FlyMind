<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import type {DiagramContent} from '../core/model'
import type {DiagramOperation,Collection} from '../core/operations'
import Icon from './Icon.vue'
const props=defineProps<{
  content:DiagramContent;selected:string;horizontal:boolean;disabled:boolean
  apply:(ops:DiagramOperation[])=>Promise<boolean|undefined>
}>()
const collections=computed<Collection[]>(()=>props.content.kind==='swimlane'?['lanes','phases']:['architecture','technical'].includes(props.content.kind)?['groups']:[])
const caption={lanes:'泳道',phases:'阶段',groups:'分层'}
const field={lanes:'laneId',phases:'phaseId',groups:'groupId'} as const
const names=ref<Record<Collection,string>>({lanes:'',phases:'',groups:''})
const source=ref(''),target=ref(''),label=ref(''),feedback=ref(false),edgeId=ref('')
const nodes=computed(()=>props.content.nodes.filter(n=>n.kind!=='note'))
const nodeName=computed(()=>new Map(nodes.value.map(n=>[n.id,n.label])))
const structural=computed(()=>props.content.kind!=='swimlane'||!props.horizontal)
const canSave=computed(()=>source.value&&target.value&&source.value!==target.value&&!props.disabled)
function reset(){
  edgeId.value='';label.value='';feedback.value=false
  source.value=nodeName.value.has(props.selected)?props.selected:nodes.value[0]?.id??''
  target.value=nodes.value.find(n=>n.id!==source.value)?.id??''
}
function choose(id:string){
  const e=props.content.edges.find(e=>e.id===id)
  if(!e){reset();return}
  edgeId.value=id;source.value=e.source;target.value=e.target
  label.value=e.label??'';feedback.value=e.kind==='feedback'
}
watch(()=>props.selected,id=>{if(id)choose(id)},{immediate:true})
if(!source.value)reset()
async function saveEdge(){
  if(!canSave.value)return
  const changes={source:source.value,target:target.value,label:label.value.trim(),kind:feedback.value?'feedback' as const:'flow' as const}
  const id=edgeId.value||crypto.randomUUID()
  const operation:DiagramOperation=edgeId.value?{op:'update_edge',id,changes}:{op:'add_edge',edge:{...changes,id}}
  if(await props.apply([operation]))choose(id)
}
async function removeEdge(){
  if(edgeId.value&&await props.apply([{op:'remove_edge',id:edgeId.value}]))reset()
}
async function createGroup(collection:Collection){
  const label=names.value[collection].trim()
  if(label&&await props.apply([{op:'add_container',collection,item:{id:crypto.randomUUID(),label}}]))names.value[collection]=''
}
async function rename(collection:Collection,id:string,event:Event){
  const input=event.target as HTMLInputElement,original=props.content[collection].find(item=>item.id===id)!.label,label=input.value.trim()
  if(!label||label===original||!await props.apply([{op:'update_container',collection,id,changes:{label}}]))input.value=original
}
function removable(collection:Collection,id:string){
  return (collection==='groups'&&props.content.kind==='technical'||props.content[collection].length>1)&&!props.content.nodes.some(n=>n[field[collection]]===id)
}
</script>

<template>
  <fieldset class="structure-fields" :disabled="disabled">
    <section v-for="c in collections" :key="c">
      <h3>{{caption[c]}}</h3>
      <div v-for="item in content[c]" :key="item.id" class="structure-line">
        <input :aria-label="caption[c]+'名称 '+item.label" :value="item.label" maxlength="80" @change="rename(c,item.id,$event)" @keydown.enter="($event.target as HTMLInputElement).blur()"/>
        <button v-if="structural&&removable(c,item.id)" class="studio-icon" :aria-label="'删除空'+caption[c]+item.label" @click="apply([{op:'remove_container',collection:c,id:item.id}])"><Icon name="close" :size="14"/></button>
      </div>
      <form v-if="structural" class="structure-line" @submit.prevent="createGroup(c)">
        <input v-model="names[c]" :placeholder="'新'+caption[c]+'名称'" :aria-label="'新'+caption[c]+'名称'" maxlength="80"/>
        <button class="studio-icon" :aria-label="'添加'+caption[c]" :disabled="!names[c].trim()"><Icon name="plus" :size="16"/></button>
      </form>
    </section>
    <p v-if="!structural">切换到纵向排版可增删泳道和阶段。</p>
    <h3>连线</h3>
    <p v-if="nodes.length<2">添加第二个节点后，即可在这里连接。</p>
    <template v-else>
      <label class="studio-field">编辑对象<select aria-label="选择连线" :value="edgeId" @change="choose(($event.target as HTMLSelectElement).value)">
        <option value="">新建连线</option>
        <option v-for="e in content.edges" :key="e.id" :value="e.id">{{nodeName.get(e.source)}} → {{nodeName.get(e.target)}} {{e.label}}</option>
      </select></label>
      <label class="studio-field">起点<select v-model="source" aria-label="连线起点"><option v-for="node in nodes" :key="node.id" :value="node.id">{{node.label}}</option></select></label>
      <label class="studio-field">终点<select v-model="target" aria-label="连线终点"><option v-for="node in nodes" :key="node.id" :value="node.id" :disabled="node.id===source">{{node.label}}</option></select></label>
      <label class="studio-field">连线文字<input v-model="label" aria-label="连线文字" placeholder="可选" maxlength="200"/></label>
      <label class="studio-checkbox"><input v-model="feedback" type="checkbox"/>返回路径</label>
      <div class="structure-line">
        <button class="studio-primary" :disabled="!canSave" @click="saveEdge">{{edgeId?'更新连线':'连接节点'}}</button>
        <button v-if="edgeId" class="studio-secondary" @click="removeEdge">删除连线</button>
      </div>
    </template>
  </fieldset>
</template>
<style scoped>
.structure-fields{margin:0;padding:0;border:0;min-width:0}
.structure-fields h3{font-size:13px;color:var(--ui-text);margin:0 0 12px}
.structure-fields section{padding-bottom:15px;border-bottom:1px solid var(--ui-border);margin-bottom:15px}
.structure-line{display:flex;width:100%;gap:4px;align-items:center;margin-top:7px}
.structure-line input{flex:1;min-width:0;padding:8px;border:1px solid var(--ui-border);border-radius:7px;background:var(--ui-input);color:var(--ui-text)}
.structure-fields .studio-field{margin-bottom:12px}
.structure-fields :is(select,input){max-width:100%}
</style>
