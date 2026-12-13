<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue'
import type {NativeClient,AssistantPreview} from '../services/native-client'
import {describeAssistantChanges} from '../services/assistant-diff'
import type {DiagramKind,DiagramContent} from '../core/model'
import type {StudioAppearance} from '../state/studio-appearance'
import Icon from './Icon.vue'
import DrawioHost from './DrawioHost.vue'

const props=defineProps<{
  client:NativeClient;diagramId?:string;teamId?:string;content?:DiagramContent;kind?:DiagramKind
  labels:Record<DiagramKind,string>;kinds:DiagramKind[];groups:{id:string;name:string}[]
  selection:string[];disabled:boolean;appearance:StudioAppearance;revision?:number
  checkpoint:()=>Promise<number|undefined>
  apply:(preview:AssistantPreview,requestId:string,revision?:number,group?:string)=>Promise<void>
}>()
const emit=defineEmits<{close:[];connect:[];refresh:[]}>()
const configured=ref<boolean>(),problem=ref(''),working=ref(false),applying=ref(false)
const draft=ref(''),promptBox=ref<HTMLTextAreaElement>(),group=ref(''),newKind=ref<DiagramKind>('flowchart')
const transcript=ref<{request:string;reply:string}[]>([])
const kind=computed(()=>props.kind??newKind.value)
const scopeChoice=ref<'auto'|'selection'|'whole'>('auto')
const effectiveSelection=computed(()=>props.diagramId&&scopeChoice.value!=='whole'?props.selection:[])
const scopeMode=computed(()=>effectiveSelection.value.length?'selection':'whole')
const selected=computed(()=>props.content?.nodes.filter(n=>props.selection.includes(n.id))??[])
const proposal=shallowRef<{preview:AssistantPreview;revision?:number;requestId:string;selection:string[];base?:DiagramContent}>()
const painted=ref(false),copied=ref(false),manual=ref(''),dialog=ref<HTMLDialogElement>()
const changeRows=computed(()=>proposal.value?describeAssistantChanges(proposal.value.base,proposal.value.preview.content):[])
const sameSelection=(before:string[],after:string[])=>{
  if(before.length!==after.length)return false
  const remaining=[...after]
  for(const id of before){
    const index=remaining.indexOf(id)
    if(index<0)return false
    remaining.splice(index,1)
  }
  return true
}
const stale=computed(()=>{const p=proposal.value;return !!p&&(p.revision!==props.revision||!sameSelection(p.selection,effectiveSelection.value))})
let generation=0,handoffGeneration=0
function invalidateHandoff(){
  handoffGeneration++;copied.value=false;manual.value=''
}
watch(()=>props.diagramId,()=>{
  invalidateHandoff()
  if(applying.value)return
  generation++;working.value=false;proposal.value=undefined;transcript.value=[];draft.value='';problem.value='';scopeChoice.value='auto'
})
watch([draft,group,kind,scopeChoice,()=>props.teamId,()=>[...props.selection]],invalidateHandoff)
onBeforeUnmount(()=>{generation++;handoffGeneration++})
async function load(){
  problem.value=''
  try{configured.value=(await props.client.assistantStatus()).enabled}
  catch{configured.value=false;problem.value='暂时无法连接内置助手。可以用 Agent 继续绘图。'}
}
onMounted(()=>{void load();promptBox.value?.focus()})
function closePreview(){
  if(applying.value)return
  dialog.value?.close();proposal.value=undefined;problem.value=''
  void nextTick(()=>promptBox.value?.focus())
}
function generationError(error:unknown){
  const code=(error as {code?:unknown})?.code
  if(code==='HEAVY_WORK_MEMORY_LOW'||code==='HEAVY_WORK_MEMORY_PRESSURE')return '当前绘图资源繁忙，需求已保留。请稍后手动重试；系统不会自动重复调用模型。'
  return error instanceof Error?error.message:'生成失败，请重试。'
}
async function generate(){
  if(!draft.value.trim()||working.value||props.disabled||applying.value)return
  const requestedSelection=[...effectiveSelection.value]
  if(requestedSelection.length>100){problem.value='当前选区超过 100 项，请缩小选区；如需整体调整请清空选区后使用整图编辑。';return}
  const current=++generation,id=props.diagramId,selection=requestedSelection
  let base:DiagramContent|undefined
  working.value=true;problem.value='';invalidateHandoff()
  try{
    const revision=await props.checkpoint()
    if(current!==generation)return
    if(!sameSelection(selection,effectiveSelection.value)){problem.value='编辑范围或选区已变化，需求已保留。请重新生成预览。';return}
    if(id){
      const latest=await props.client.get(id)
      if(current!==generation)return
      if(latest.revision!==revision||'mode' in latest.document)throw new Error('图形已有新的修改，请重新生成预览。')
      base=JSON.parse(JSON.stringify(latest.document.content)) as DiagramContent
    }
    const history=transcript.value.slice(-4).flatMap(t=>[t.request.slice(0,2000),t.reply.slice(0,2000)])
    const preview=await props.client.previewAI({kind:kind.value,prompt:draft.value.trim(),history,...(id?{id,expectedRevision:revision,selection}:{})})
    if(current!==generation)return
    if(!sameSelection(selection,effectiveSelection.value)){problem.value='编辑范围或选区已变化，需求已保留。请重新生成预览。';return}
    proposal.value={preview,revision,requestId:crypto.randomUUID(),selection:[...selection],base};painted.value=false
    await nextTick();dialog.value?.showModal()
  }catch(e){if(current===generation)problem.value=generationError(e)}
  finally{if(current===generation)working.value=false}
}
async function confirm(){
  const p=proposal.value
  if(!p||!painted.value||stale.value||applying.value||props.disabled)return
  const editedDiagram=props.diagramId
  applying.value=true;problem.value=''
  try{
    await props.apply(p.preview,p.requestId,p.revision,group.value||undefined)
    if(editedDiagram===undefined||editedDiagram===props.diagramId){
      transcript.value.push({request:draft.value,reply:p.preview.summary})
      transcript.value=transcript.value.slice(-5)
      draft.value=''
    }
    dialog.value?.close();proposal.value=undefined
    await nextTick();promptBox.value?.focus()
  }catch(e){problem.value=e instanceof Error?e.message:'应用失败，请重试。'}
  finally{
    applying.value=false
    if(editedDiagram!==undefined&&editedDiagram!==props.diagramId){generation++;working.value=false;proposal.value=undefined;transcript.value=[];draft.value='';problem.value='';scopeChoice.value='auto'}
  }
}
async function handoff(){
  const requirement=draft.value.trim()
  if(!requirement||props.disabled)return
  const current=++handoffGeneration,id=props.diagramId,teamId=props.teamId,selectedIds=[...effectiveSelection.value],targetKind=kind.value,groupId=group.value
  copied.value=false;manual.value=''
  const target=id?'读取图形 '+id+' 的最新内容和修订，增量编辑原图，保留无关分支和手动布局。':'创建一张'+props.labels[targetKind]+'。'+(groupId?'保存到 workspaceGroupId='+groupId+'。':'按当前任务命名并归入对应分组。')
  const scope=id?selectedIds.length?'编辑范围以这些元素为锚点：'+selectedIds.join('、')+'。仅进行与这些元素直接相关的修改或新增，其余对象、布局和样式保持不变。':'整图编辑：允许调整全部对象，保留图形 ID 与无关内容。':''
  const text=['使用 FlyMind MCP，先核对当前工作区'+(teamId?'（团队 ID '+teamId+'）':'（本机工作区）')+'。',target,scope,requirement,'按该类型的绘图规范检查，完成后返回可编辑链接。'].filter(Boolean).join('\n')
  try{
    await navigator.clipboard.writeText(text)
    if(current===handoffGeneration)copied.value=true
  }catch{
    if(current===handoffGeneration)manual.value=text
  }
}
const examples:Record<DiagramKind,string>={
  flowchart:'画出请假申请、主管审批和驳回重提的流程',
  mindmap:'把产品上线计划拆成研发、运营和验收三个分支',
  swimlane:'按客户、销售、交付三个角色画订单交付流程',
  architecture:'按接入层、服务层和数据层整理订单平台',
  technical:'用 Nginx、Spring Boot、Redis 和 MySQL 画技术架构',
  dataflow:'展示订单数据从采集、清洗到报表的流向'
}
const selectedExamples:Record<DiagramKind,string>={
  flowchart:'在选中节点后增加复核环节，保留其他内容',
  mindmap:'给选中主题补充两个可执行的子任务',
  swimlane:'在选中节点后补充交接确认，保留其他泳道',
  architecture:'为选中组件补充一个关键依赖，保留其他内容',
  technical:'为选中组件补充必要的上下游连接，保留其他内容',
  dataflow:'在选中节点后补充质量校验，保留其他内容'
}
const wholeDiagramExamples:Record<DiagramKind,string>={
  flowchart:'整体优化这张流程图的分支命名和异常路径，保留现有结构',
  mindmap:'整体整理这张脑图的层级和分支命名，保留现有主题',
  swimlane:'整体检查这张泳道图的职责分配和回流路径，保留现有布局',
  architecture:'整体梳理这张应用架构图的分层和组件关系，保留现有布局',
  technical:'整体校核这张技术架构图的组件标识和连接关系，保留现有布局',
  dataflow:'整体梳理这张数据流图的数据去向和命名，保留现有布局'
}
const example=computed(()=>props.diagramId?(scopeMode.value==='selection'?selectedExamples:wholeDiagramExamples)[kind.value]:examples[kind.value])
</script>

<template>
  <aside class="drawing-assistant" aria-label="绘图助手">
    <div class="assistant-head"><Icon name="sparkles"/><strong>AI 绘图</strong><button class="studio-icon" aria-label="关闭绘图助手" @click="emit('close')"><Icon name="close"/></button></div>
    <div class="assistant-scroll">
      <template v-if="!diagramId">
        <label class="studio-field">图形类型<select v-model="newKind" :disabled="working"><option v-for="k in kinds" :key="k" :value="k">{{labels[k]}}</option></select></label>
        <label class="studio-field">保存到<select v-model="group" :disabled="working"><option value="">按任务自动分组</option><option v-for="g in groups" :key="g.id" :value="g.id">{{g.name}}</option></select></label>
      </template>
      <div v-for="(item,i) in transcript" :key="i" class="assistant-turn"><p>{{item.request}}</p><span>{{item.reply}}</span></div>
      <div v-if="diagramId" class="assistant-target"><Icon :name="kind"/><strong>{{content?.title}}</strong></div>
      <p v-if="selected.length">已选 {{selected.length}} 项 · {{selected.slice(0,3).map(n=>n.label).join('、')}}</p>
      <div v-if="diagramId" class="assistant-scope" role="group" aria-label="编辑范围">
        <button type="button" :class="{active:scopeMode==='selection'}" :aria-pressed="scopeMode==='selection'" :disabled="working||!selection.length" @click="scopeChoice='selection'">选区局部</button>
        <button type="button" :class="{active:scopeMode==='whole'}" :aria-pressed="scopeMode==='whole'" :disabled="working" @click="scopeChoice='whole'">整图编辑</button>
      </div>
      <p v-if="diagramId" class="assistant-scope-note">{{scopeMode==='selection'?'仅进行与选中对象直接相关的修改或新增。':selection.length?'已切换为整图编辑；本次忽略当前选区，允许调整全部对象。':'当前无选区，按整图编辑。'}}</p>
      <p v-if="configured===false">当前工作区使用外部 Agent。复制需求发给已连接 FlyMind 的 Agent，完成后刷新查看。</p>
      <p v-if="problem&&!proposal" class="assistant-error" role="alert">{{problem}}</p>
      <button class="assistant-example" :disabled="working" @click="draft=example;promptBox?.focus()">{{example}} ↗</button>
      <textarea ref="promptBox" v-model="draft" :disabled="working" maxlength="8000" aria-label="绘图需求" :placeholder="diagramId?'这张图想怎样改？':'想画什么？'" rows="5" @keydown.ctrl.enter.prevent="configured?generate():handoff()" @keydown.meta.enter.prevent="configured?generate():handoff()"/>
      <p v-if="configured">生成时会将需求{{diagramId?'和当前图形内容':''}}发给工作区配置的模型。确认后保存。</p>
      <button v-if="configured" class="studio-primary assistant-cta" :disabled="disabled||working||!draft.trim()" @click="generate">{{working?'正在生成并校验…':'生成预览'}}</button>
      <button v-else-if="configured===false" class="studio-primary assistant-cta" :disabled="disabled||!draft.trim()" @click="handoff">{{copied?'已复制，粘贴到 Agent':'复制绘图需求'}}</button>
      <textarea v-if="manual" :value="manual" readonly aria-label="复制给 Agent 的内容" @focus="($event.target as HTMLTextAreaElement).select()"/>
      <div class="assistant-links"><button class="studio-text-btn" @click="emit('connect')">连接 Agent</button><button v-if="configured" class="studio-text-btn" :disabled="working||disabled||!draft.trim()" @click="handoff">{{copied?'已复制':'复制给 Agent'}}</button><button v-else class="studio-text-btn" :disabled="disabled" @click="emit('refresh')">刷新图形</button></div>
    </div>
    <dialog v-if="proposal" ref="dialog" class="assistant-modal" aria-label="AI 绘图预览" @cancel.prevent="closePreview">
      <div class="assistant-head"><Icon name="sparkles"/><strong>{{proposal.preview.content.title}}</strong><button class="studio-icon" aria-label="关闭预览" :disabled="applying" @click="closePreview"><Icon name="close"/></button></div>
      <p class="assistant-summary">{{proposal.preview.summary}}</p>
      <section class="assistant-diff" aria-label="实际修改清单">
        <strong>实际修改清单（{{changeRows.length}} 项）</strong>
        <ol><li v-for="(row,index) in changeRows" :key="index" :class="'diff-'+row.tone">{{row.text}}</li></ol>
      </section>
      <div class="assistant-canvas" inert><DrawioHost preview :session-key="'assistant-'+proposal.requestId" :initial-x-m-l="proposal.preview.xml" :appearance="appearance" @ready="painted=true" @error="problem='预览无法打开，请返回后重试。'"/></div>
      <p v-if="stale||problem" class="assistant-error" role="alert">{{stale?'原图或选区已变化，请返回重新生成。':problem}}</p>
      <div class="studio-dialog-actions"><button class="studio-secondary" :disabled="applying" @click="closePreview">返回修改</button><button class="studio-primary" :disabled="!painted||stale||disabled||applying" @click="confirm">{{applying?'正在保存…':diagramId?'应用修改':'创建并打开'}}</button></div>
    </dialog>
  </aside>
</template>

<style scoped>
.drawing-assistant{display:flex;flex-direction:column;width:min(340px,95vw);flex:none;min-height:0;border-left:1px solid var(--ui-border);background:var(--ui-main);color:var(--ui-text)}
.assistant-head,.assistant-target,.assistant-links{display:flex;align-items:center;gap:10px}
.assistant-head{padding:12px 16px;border-bottom:1px solid var(--ui-border);font-size:15px}
.assistant-head svg,.assistant-target svg{color:var(--ui-accent);flex:none}.assistant-head button{margin-left:auto}
.assistant-scroll{overflow:auto;padding:18px}
.assistant-target{margin:0 0 14px;overflow-wrap:anywhere}
.assistant-turn p{border-radius:12px 12px 0;padding:12px;background:var(--ui-active);color:var(--ui-text);white-space:pre-line}
.assistant-turn{padding-bottom:18px;overflow-wrap:anywhere}
.drawing-assistant p{line-height:1.7;color:var(--ui-muted);overflow-wrap:anywhere}
.drawing-assistant textarea{display:block;padding:12px;width:100%;resize:vertical;border-radius:10px;border:1px solid var(--ui-border);background:var(--ui-input);line-height:1.6}
.drawing-assistant .assistant-example{color:var(--ui-accent);text-align:left;padding:10px 0 14px;line-height:1.6}
.assistant-scope{display:flex;gap:6px;margin:8px 0 4px}
.assistant-scope button{flex:1;padding:7px 10px;border:1px solid var(--ui-border);border-radius:999px;background:var(--ui-input);color:var(--ui-muted);cursor:pointer}
.assistant-scope button.active{border-color:var(--ui-accent);background:var(--ui-active);color:var(--ui-accent);font-weight:600}
.assistant-scope button:disabled{opacity:.55;cursor:not-allowed}
.assistant-scope-note{margin:0 0 6px;font-size:12px;line-height:1.5}
.assistant-links{justify-content:space-between;margin-top:8px}.assistant-cta{width:100%;margin-top:10px}
.assistant-modal{margin:auto;width:min(1080px,93vw);max-width:none;max-height:calc(100dvh - 24px);overflow:hidden;padding:18px 22px;border:1px solid var(--ui-border);border-radius:18px;color:var(--ui-text);background:var(--ui-raised);box-shadow:var(--ui-shadow)}
.assistant-modal[open]{display:flex;flex-direction:column}
.assistant-modal::backdrop{background:#11182e66}.assistant-modal .assistant-head{flex:none;padding:0 0 10px}
.assistant-modal .assistant-summary{flex:0 1 auto;max-height:9em;overflow:auto;margin:0 0 10px}
.assistant-modal .assistant-diff{flex:0 1 auto;min-height:0;max-height:8.5em;overflow:auto;margin:0 0 10px;padding:7px 10px;border:1px solid var(--ui-border);border-radius:10px;background:var(--ui-input)}
.assistant-modal .assistant-diff strong{display:block;font-size:12px;line-height:1.5;color:var(--ui-text)}
.assistant-modal .assistant-diff ol{margin:3px 0 0;padding-left:1.4em}
.assistant-modal .assistant-diff li{line-height:1.55;color:var(--ui-muted);overflow-wrap:anywhere}
.assistant-modal .assistant-diff .diff-add{color:var(--ui-accent)}
.assistant-modal .assistant-diff .diff-remove{color:var(--ui-danger)}
.assistant-modal .assistant-canvas{display:flex;flex:0 1 58dvh;height:auto;min-height:180px;overflow:hidden;border-radius:10px;border:1px solid var(--ui-border)}
.assistant-modal .assistant-error{flex:none;margin:8px 0 0}
.assistant-modal .studio-dialog-actions{flex:none;margin-top:14px;padding-top:12px;border-top:1px solid var(--ui-border)}
.drawing-assistant .assistant-error{color:var(--ui-danger)}
@media(max-height:480px){.assistant-modal{max-height:calc(100dvh - 12px);padding:12px 16px}.assistant-modal .assistant-summary{max-height:4.8em}.assistant-modal .assistant-diff{max-height:4.8em;padding-block:5px}.assistant-modal .assistant-canvas{min-height:88px}.assistant-modal .studio-dialog-actions{margin-top:8px;padding-top:8px}}
@media(max-width:1120px){.drawing-assistant{position:absolute;z-index:6;right:0;inset-block:0;box-shadow:var(--ui-shadow)}}
</style>
