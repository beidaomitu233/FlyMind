<script setup lang="ts">
import {shallowRef,watch,onBeforeUnmount,nextTick,computed} from 'vue'
import DrawioHost from './DrawioHost.vue'
import type {DrawioAppearance} from '../engine/drawio-host/appearance'
import type {InsertTopicMode,TopicSelection} from '../engine/drawio-host/topic-editing'
import {DrawioHostProtocolError,HOST_PREPARATION_TIMEOUT_MS,type HostPhase,type HostReady,type HostXML,type HostError,type HostSaveRequested} from '../engine/drawio-host/controller'
import {OPEN_STAGES,hostPhaseStage} from './boot-stages'
import {emitViewportOpenMetric} from './viewport-metrics'

interface DocumentInput {sessionKey:string;initialXML:string;title?:string}
interface Slot extends DocumentInput {engineKey:string;ready:boolean;warm?:boolean;failed?:boolean;phase?:HostPhase;deferInitialLoadMs?:number}
type Host=InstanceType<typeof DrawioHost>
const WARM_ENGINE_INITIAL_LOAD_DELAY_MS=5000
// A warm engine only needs a valid tiny document to complete the public embed
// handshake. Loading the current business diagram into the spare would duplicate
// large XML parse work and memory without making that spare a correct cache for
// a different target document.
const warmPlaceholderXML=()=>'<mxfile><diagram id="warm"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><UserObject id="warm-title" label="FlyMind" fmDocumentId="warm-placeholder"><mxCell vertex="1" parent="1" style="fontFamily=Noto Sans CJK SC;fontSize=16;"><mxGeometry width="100" height="24" as="geometry"/></mxCell></UserObject></root></mxGraphModel></diagram></mxfile>'
const props=defineProps<DocumentInput&{warmupKey?:string;loading?:boolean;layoutLoading?:boolean;layoutLoadingLabel?:string;appearance?:DrawioAppearance;collaboration?:boolean}>()
const emit=defineEmits<{ready:[event:HostReady];xml:[event:HostXML];error:[event:HostError];saveRequested:[event:HostSaveRequested];historyRequested:[action:'undo'|'redo'];selectionChanged:[selection:TopicSelection]}>()
const slots=shallowRef<Slot[]>(props.sessionKey?[{sessionKey:props.sessionKey,initialXML:props.initialXML,title:props.title,engineKey:props.sessionKey,ready:false}]:[])
const displayedKey=shallowRef(props.sessionKey)
const hosts=new Map<string,Host>()
const preparing=shallowRef(false)
const covering=computed(()=>{const active=slots.value.find(slot=>slot.sessionKey===displayedKey.value);return !!props.loading||preparing.value||!!active&&!active.ready&&!active.failed})
let disposed=false
let waitingForEngine:{engineKey:string;input:DocumentInput}|undefined
const pending=shallowRef<{key:string;resolve:()=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}|undefined>()
function error(code:string,message:string){return new DrawioHostProtocolError(code,message)}
function activeHost(){const slot=slots.value.find(slot=>slot.sessionKey===displayedKey.value),host=slot&&hosts.get(slot.engineKey);if(!host)throw error('NOT_READY','当前画布尚未就绪');return host}
function isActive(key:string){return key===displayedKey.value&&key===props.sessionKey}
function discardPrepared(){
  const cancelledKey=pending.value?.key,cancelledEngineKey=waitingForEngine?.engineKey??(cancelledKey?slots.value.find(slot=>slot.sessionKey===cancelledKey)?.engineKey:undefined)
  waitingForEngine=undefined
  if(pending.value){clearTimeout(pending.value.timer);emitViewportOpenMetric({name:'prepare-cancelled',sessionKey:cancelledKey!,engineKey:cancelledEngineKey,slots:slots.value.length});pending.value.reject(error('PREPARATION_CANCELLED','已取消候选画布'));pending.value=undefined}
  preparing.value=false
  slots.value=slots.value.filter(slot=>slot.sessionKey===displayedKey.value||(slot.ready||slot.warm)&&!slot.failed)
}
let warmTimer:ReturnType<typeof setTimeout>|undefined
function warmSpare(){
  clearTimeout(warmTimer)
  // Keep the first second after activation for the user's diagram. A spare
  // vendor engine boot is heavy enough to delay first text editing if it
  // starts immediately behind the reveal.
  warmTimer=setTimeout(()=>{
    const active=slots.value.find(slot=>slot.sessionKey===displayedKey.value)
    if(disposed||preparing.value||slots.value.length!==1||!active?.ready||!active.initialXML.includes('fmDocumentId=')||/math\s*=\s*["']1["']/.test(active.initialXML))return
    const key=active.sessionKey+'-standby'
    slots.value=[active,{sessionKey:key,engineKey:key,initialXML:warmPlaceholderXML(),title:'',ready:false,warm:true,phase:'configure',deferInitialLoadMs:WARM_ENGINE_INITIAL_LOAD_DELAY_MS}]
    emitViewportOpenMetric({name:'warm-spare',sessionKey:key,engineKey:key,slots:slots.value.length,warm:true})
  },1000)
}
function activate(key:string){
  const target=slots.value.find(slot=>slot.sessionKey===key&&slot.ready)
  if(!target)return false
  if(displayedKey.value===key){preparing.value=false;return true}
  // Atomically reveal the prepared document; retain the old engine as one inert spare.
  displayedKey.value=key;preparing.value=false
  emitViewportOpenMetric({name:'activate',sessionKey:key,engineKey:target.engineKey,slots:slots.value.length})
  void nextTick(()=>{if(!disposed&&isActive(key)){emit('ready',{sessionKey:key});warmSpare()}})
  return true
}
function prepare(input:DocumentInput):Promise<void>{
  if(disposed)return Promise.reject(error('SESSION_CLOSED','画布已关闭'))
  if(!input.sessionKey||!input.initialXML)return Promise.reject(error('INVALID_INITIAL_DOCUMENT','候选画布信息无效'))
  if(input.sessionKey===displayedKey.value)return slots.value.find(slot=>slot.sessionKey===displayedKey.value)?.ready?Promise.resolve():Promise.reject(error('NOT_READY','当前画布仍在加载'))
  const existing=slots.value.find(slot=>slot.sessionKey===input.sessionKey)
  if(existing?.ready){if(existing.initialXML!==input.initialXML)return Promise.reject(error('SESSION_CHANGED','同一会话不能替换初始内容'));return Promise.resolve()}
  discardPrepared()
  preparing.value=true
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      if(pending.value?.key!==input.sessionKey)return
      const engineKey=waitingForEngine?.input.sessionKey===input.sessionKey?waitingForEngine.engineKey:slots.value.find(slot=>slot.sessionKey===input.sessionKey)?.engineKey
      if(waitingForEngine?.input.sessionKey===input.sessionKey)waitingForEngine=undefined
      pending.value=undefined;preparing.value=false
      emitViewportOpenMetric({name:'prepare-timeout',sessionKey:input.sessionKey,engineKey,slots:slots.value.length})
      slots.value=slots.value.filter(slot=>slot.sessionKey===displayedKey.value||(slot.ready||slot.warm)&&!slot.failed)
      reject(error('PREPARATION_TIMEOUT','目标画布准备超时，原画布已保留'))
    },HOST_PREPARATION_TIMEOUT_MS)
    pending.value={key:input.sessionKey,resolve,reject,timer}
    const scope=(key:string)=>key.includes(':')?key.slice(0,key.lastIndexOf(':')):undefined
    const reusable=slots.value.find(slot=>slot.sessionKey!==displayedKey.value&&(slot.ready||slot.warm)&&scope(slot.sessionKey)&&scope(slot.sessionKey)===scope(input.sessionKey)&&slot.initialXML.includes('fmDocumentId=')&&input.initialXML.includes('fmDocumentId=')&&!/math\s*=\s*["']1["']/.test(slot.initialXML+input.initialXML))
    let adopted=false
    if(reusable){if(reusable.ready)loadReusable(reusable,input);else if(adoptBootingEngine(reusable,input))adopted=true;else waitingForEngine={engineKey:reusable.engineKey,input}}
    else slots.value=[...slots.value.filter(slot=>slot.sessionKey===displayedKey.value),{...input,engineKey:input.sessionKey,ready:false}]
    emitViewportOpenMetric({name:'prepare-start',sessionKey:input.sessionKey,engineKey:reusable?.engineKey??input.sessionKey,reused:!!reusable,warm:!!reusable?.warm,...(adopted?{adopted}:{}),slots:slots.value.length})
  })
}
function loadReusable(slot:Slot,input:DocumentInput){
 const host=hosts.get(slot.engineKey)
 if(!host){failed({sessionKey:input.sessionKey,code:'ENGINE_MISSING',message:'预热引擎不可用'});return}
 slots.value=slots.value.map(item=>item.engineKey===slot.engineKey?{...input,engineKey:slot.engineKey,ready:false,phase:'load'}:item)
 void host.loadDocument(input).catch(cause=>failed({sessionKey:input.sessionKey,code:cause.code??'LOAD_FAILED',message:cause.message}))
}
function adoptBootingEngine(slot:Slot,input:DocumentInput){
 const host=hosts.get(slot.engineKey)
 if(!host?.adoptInitialDocument(input))return false
 slots.value=slots.value.map(item=>item.engineKey===slot.engineKey?{...input,engineKey:slot.engineKey,ready:false,warm:slot.warm,phase:item.phase}:item)
 return true
}
function ready(event:HostReady){
  const slot=slots.value.find(slot=>slot.sessionKey===event.sessionKey);if(!slot||disposed)return
  emitViewportOpenMetric({name:'host-ready',sessionKey:event.sessionKey,engineKey:slot.engineKey,phase:'ready',warm:slot.warm,slots:slots.value.length})
  // DrawioHost emits ready only after the real native load and two paint frames.
  slots.value=slots.value.map(item=>item===slot?{...item,ready:true,failed:false}:item)
  if(waitingForEngine?.engineKey===slot.engineKey){const waiting=waitingForEngine;waitingForEngine=undefined;if(pending.value?.key===waiting.input.sessionKey){loadReusable(slot,waiting.input);return}}
  if(pending.value?.key===event.sessionKey){const request=pending.value;pending.value=undefined;preparing.value=false;clearTimeout(request.timer);request.resolve();if(props.sessionKey===event.sessionKey)activate(event.sessionKey)}
  else if(isActive(event.sessionKey)){emit('ready',event);warmSpare()}
  else warmWelcomeSpare()
}
function failed(event:HostError){
  if(waitingForEngine&&slots.value.some(slot=>slot.sessionKey===event.sessionKey&&slot.engineKey===waitingForEngine?.engineKey)){const input=waitingForEngine.input;waitingForEngine=undefined;failed({...event,sessionKey:input.sessionKey});return}
  const failedSlot=slots.value.find(slot=>slot.sessionKey===event.sessionKey)
  emitViewportOpenMetric({name:'host-error',sessionKey:event.sessionKey,engineKey:failedSlot?.engineKey,slots:slots.value.length})
  if(event.sessionKey!==displayedKey.value){
    slots.value=slots.value.map(slot=>slot.sessionKey===event.sessionKey?{...slot,failed:true}:slot)
    if(pending.value?.key===event.sessionKey){const request=pending.value;pending.value=undefined;clearTimeout(request.timer);slots.value=slots.value.filter(slot=>slot.sessionKey===displayedKey.value||(slot.ready||slot.warm)&&!slot.failed);preparing.value=false;request.reject(error(event.code,event.message));return}
    // An inactive failed engine is never a safe reuse candidate. Drop it and
    // replace the spare after the active document; do not disturb the open canvas.
    slots.value=slots.value.filter(slot=>slot.sessionKey!==event.sessionKey)
    if(slots.value.find(slot=>slot.sessionKey===displayedKey.value)?.ready)warmSpare()
    return
  }
  if(isActive(event.sessionKey)){slots.value=slots.value.map(slot=>slot.sessionKey===event.sessionKey?{...slot,failed:true}:slot);emit('error',event)}
}
function hostPhase(event:{sessionKey:string;phase:HostPhase}){
  if(disposed)return
  const slot=slots.value.find(slot=>slot.sessionKey===event.sessionKey)
  if(slot)emitViewportOpenMetric({name:'host-phase',sessionKey:event.sessionKey,engineKey:slot.engineKey,phase:event.phase,warm:slot.warm,slots:slots.value.length})
  slots.value=slots.value.map(slot=>slot.sessionKey===event.sessionKey?{...slot,phase:event.phase}:slot)
}
// Slot whose open pipeline the overlay should narrate: the pending target,
// the warm engine still booting for it, or the displayed-but-unready slot.
const bootFocus=computed<Slot|undefined>(()=>{
  const key=pending.value?.key
  if(key)return slots.value.find(slot=>slot.sessionKey===key)??slots.value.find(slot=>slot.engineKey===waitingForEngine?.engineKey)
  const active=slots.value.find(slot=>slot.sessionKey===displayedKey.value)
  return active&&!active.ready?active:undefined
})
const bootStage=computed(()=>{
  if(!covering.value)return -1
  const focus=bootFocus.value
  if(!focus||focus.ready)return 0
  return hostPhaseStage(focus.phase??'configure')
})
const bootLabel=computed(()=>OPEN_STAGES[Math.max(0,bootStage.value)])
const engineSlow=shallowRef(false)
let slowTimer:ReturnType<typeof setTimeout>|undefined
watch(bootStage,stage=>{
  clearTimeout(slowTimer);slowTimer=undefined;engineSlow.value=false
  if(stage===1&&!disposed)slowTimer=setTimeout(()=>{if(bootStage.value===1)engineSlow.value=true},7000)
})
function warmWelcomeSpare(){
 if(disposed||displayedKey.value||pending.value||waitingForEngine||slots.value.length!==1)return
 const first=slots.value[0]
 if(!first?.warm||!first.ready||!first.sessionKey.endsWith(':welcome-warm-1'))return
 const key=first.sessionKey.replace(/-1$/,'-2')
 // Chain the second welcome engine only after the first is reusable. Starting
 // both vendor engines together doubles parse/compile work in their shared
 // renderer process and delays an immediate cold click.
 slots.value=[first,{sessionKey:key,engineKey:key,initialXML:first.initialXML,title:'',ready:false,warm:true,deferInitialLoadMs:WARM_ENGINE_INITIAL_LOAD_DELAY_MS}]
 emitViewportOpenMetric({name:'initial-warmup-spare',sessionKey:key,engineKey:key,slots:slots.value.length,warm:true})
}
watch(()=>props.warmupKey,key=>{
 if(!key||disposed||displayedKey.value||slots.value.length)return
 const sessionKey=key+':welcome-warm',initialXML=warmPlaceholderXML()
 slots.value=[{sessionKey:sessionKey+'-1',engineKey:sessionKey+'-1',initialXML,title:'',ready:false,warm:true,deferInitialLoadMs:WARM_ENGINE_INITIAL_LOAD_DELAY_MS}]
 emitViewportOpenMetric({name:'initial-warmup',sessionKey:sessionKey+'-1',engineKey:sessionKey+'-1',slots:1,warm:true})
},{immediate:true})
watch(()=>props.sessionKey,key=>{
  if(!key){discardPrepared();slots.value=[];displayedKey.value='';return}
  if(key===displayedKey.value)return
  if(activate(key))return
  // Compatibility for an initial/direct activation: preserve the old frame while preparing.
  void prepare({sessionKey:key,initialXML:props.initialXML,title:props.title}).then(()=>{if(props.sessionKey===key)activate(key)}).catch(cause=>{if(!disposed)emit('error',{sessionKey:key,code:cause.code??'PREPARATION_FAILED',message:cause.message})})
},{flush:'post'})
onBeforeUnmount(()=>{disposed=true;clearTimeout(warmTimer);clearTimeout(slowTimer);discardPrepared();hosts.clear()})
defineExpose({prepare,discardPrepared,insertTopic:(mode:InsertTopicMode)=>activeHost().insertTopic(mode),selectNode:(id:string)=>activeHost().selectNode(id),groupSelection:(ungroup=false)=>activeHost().groupSelection(ungroup),
  captureXML:()=>activeHost().captureXML(),commitAndCaptureXML:()=>activeHost().commitAndCaptureXML(),
  hasUncommittedText:()=>{try{return activeHost().hasUncommittedText()}catch{return true}},
  getSelection:()=>activeHost().getSelection(),mergeXML:(xml:string)=>activeHost().mergeXML(xml),
  isInteracting:()=>{try{return activeHost().isInteracting()}catch{return true}},
  applyRemoteXML:(fromXML:string,toXML:string)=>activeHost().applyRemoteXML(fromXML,toXML),
  undo:()=>activeHost().undo(),redo:()=>activeHost().redo(),fit:()=>activeHost().fit(),
  deleteSelectedBranch:()=>activeHost().deleteSelectedBranch()
})
</script>

<template>
  <div class="drawio-viewport" :data-appearance="appearance??'light'" :aria-busy="covering||layoutLoading">
    <slot v-if="!displayedKey&&!covering" />
    <div v-for="slot in slots" :key="slot.engineKey" class="drawio-viewport-slot" :class="{'drawio-viewport-active':slot.sessionKey===displayedKey}" :inert="slot.sessionKey!==displayedKey||covering||layoutLoading" :aria-hidden="slot.sessionKey!==displayedKey">
      <DrawioHost :ref="value=>{if(value)hosts.set(slot.engineKey,value as Host);else hosts.delete(slot.engineKey)}" :appearance="appearance??'light'" :collaboration="props.collaboration" :defer-initial-load-ms="slot.deferInitialLoadMs" :session-key="slot.sessionKey" :initial-x-m-l="slot.initialXML" :title="slot.title" @ready="ready" @error="failed" @phase="hostPhase" @history-requested="action=>{if(isActive(slot.sessionKey))emit('historyRequested',action)}" @selection-changed="selection=>{if(isActive(slot.sessionKey))emit('selectionChanged',selection)}" @xml="(event:HostXML)=>{if(isActive(event.sessionKey))emit('xml',event)}" @save-requested="(event:HostSaveRequested)=>{if(isActive(event.sessionKey))emit('saveRequested',event)}" />
    </div>
    <div class="drawio-viewport-loader" :class="{'drawio-viewport-loading':covering}" :aria-hidden="!covering" role="status" :aria-label="covering?`正在打开图形：${bootLabel}`:'加载中'">
      <div class="drawio-viewport-boot" aria-live="polite" aria-atomic="true">
        <ol class="drawio-viewport-stages">
          <li v-for="(stage,index) in OPEN_STAGES" :key="stage" class="drawio-viewport-stage" :class="{'is-done':index<bootStage,'is-active':index===bootStage}">
            <span class="drawio-viewport-stage-icon" aria-hidden="true"><svg v-if="index<bootStage" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4L19 6"/></svg><span v-else-if="index===bootStage" class="drawio-viewport-stage-spin"></span><span v-else class="drawio-viewport-stage-dot"></span></span>
            <span class="drawio-viewport-stage-text">{{stage}}</span>
            <span v-if="index===bootStage" class="drawio-viewport-ellipsis" aria-hidden="true"><i></i><i></i><i></i></span>
          </li>
        </ol>
        <p v-if="engineSlow" class="drawio-viewport-boot-hint">第一次打开会久一些，之后就会很快</p>
      </div>
    </div>
    <div class="drawio-layout-overlay" :class="{'drawio-layout-running':layoutLoading&&!covering}" :aria-hidden="!layoutLoading||covering" role="status" aria-live="polite" aria-atomic="true">
      <div class="drawio-layout-status"><span class="drawio-layout-spinner" aria-hidden="true"></span><span>{{layoutLoadingLabel||'正在排版…'}}</span></div>
    </div>
  </div>
</template>

<style scoped>
.drawio-viewport{position:relative;flex:1;min-width:0;min-height:360px;height:100%;overflow:hidden;background:var(--fm-viewport-bg,#f5f6fa)}
.drawio-viewport-slot{position:absolute;inset:0;pointer-events:none;z-index:0}
.drawio-viewport-slot:not(.drawio-viewport-active){visibility:hidden}
.drawio-viewport-active{pointer-events:auto;z-index:1}
.drawio-viewport-loader{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;background:var(--fm-viewport-bg,#f5f6fa);opacity:0;visibility:hidden;pointer-events:none}
.drawio-viewport-loading{opacity:1;visibility:visible;pointer-events:auto}
.drawio-viewport-boot{display:flex;flex-direction:column;gap:10px;padding:14px 18px;border:1px solid var(--ui-border,#e0e1e6);border-radius:12px;background:var(--ui-panel,#fff);color:var(--ui-text,#1c2024);box-shadow:0 4px 20px #0000000c;font:13px "Segoe UI","Microsoft YaHei",sans-serif;opacity:0}
.drawio-viewport-loading .drawio-viewport-boot{animation:drawio-viewport-reveal 1ms linear 140ms forwards}
.drawio-viewport-stages{display:flex;flex-direction:column;gap:7px;margin:0;padding:0;list-style:none}
.drawio-viewport-stage{display:flex;align-items:center;gap:8px;color:var(--fm-viewport-text,#9aa2b4);font-size:12px;line-height:1.4}
.drawio-viewport-stage.is-active{color:var(--ui-text,#1c2024);font-weight:500}
.drawio-viewport-stage.is-done{color:var(--fm-viewport-text,#747f94)}
.drawio-viewport-stage-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:0 0 14px}
.drawio-viewport-stage.is-done .drawio-viewport-stage-icon{color:var(--fm-viewport-accent,#6775b9)}
.drawio-viewport-stage-dot{width:7px;height:7px;box-sizing:border-box;border:1.5px solid var(--fm-viewport-line,#dfe3ed);border-radius:50%}
.drawio-viewport-stage-spin{width:12px;height:12px;box-sizing:border-box;border:2px solid var(--fm-viewport-line,#dfe3ed);border-top-color:var(--fm-viewport-accent,#6775b9);border-radius:50%;animation:drawio-viewport-spin .8s linear infinite}
.drawio-viewport-ellipsis{display:inline-flex;gap:2px;margin-left:1px}
.drawio-viewport-ellipsis i{width:2.5px;height:2.5px;border-radius:50%;background:currentColor;animation:drawio-viewport-dot 1.2s ease-in-out infinite}
.drawio-viewport-ellipsis i:nth-child(2){animation-delay:.2s}
.drawio-viewport-ellipsis i:nth-child(3){animation-delay:.4s}
.drawio-viewport-boot-hint{margin:0;padding-top:2px;border-top:1px solid var(--ui-border,#e0e1e6);color:var(--fm-viewport-text,#9aa2b4);font-size:11px;line-height:1.5}
@keyframes drawio-viewport-reveal{to{opacity:1}}
@keyframes drawio-viewport-spin{to{transform:rotate(360deg)}}
@keyframes drawio-viewport-dot{0%,60%,100%{opacity:.25}30%{opacity:1}}
@media(prefers-reduced-motion:reduce){.drawio-viewport-stage-spin,.drawio-viewport-ellipsis i{animation:none}.drawio-viewport-loading .drawio-viewport-boot{animation:none;opacity:1}}
.drawio-viewport[data-appearance="dark"]{--fm-viewport-bg:#212121;--fm-viewport-text:#a1a1a1;--fm-viewport-line:#3a3a3a;--fm-viewport-accent:#8b83ff}
.drawio-viewport[data-appearance="dark"] .drawio-viewport-boot{background:#2b2b2b;border-color:#3a3a3a;color:#e1e1e1;box-shadow:0 4px 20px #0003}
.drawio-viewport[data-appearance="dark"] .drawio-viewport-stage{color:#7d7d7d}
.drawio-viewport[data-appearance="dark"] .drawio-viewport-stage.is-active{color:#e1e1e1}
.drawio-viewport[data-appearance="dark"] .drawio-viewport-stage.is-done{color:#a1a1a1}
.drawio-viewport[data-appearance="dark"] .drawio-viewport-boot-hint{border-top-color:#3a3a3a;color:#7d7d7d}
.drawio-layout-overlay{position:absolute;inset:0;z-index:3;display:flex;align-items:center;justify-content:center;background:rgba(250,250,252,.48);opacity:0;visibility:hidden;pointer-events:none;transition:opacity 160ms ease,visibility 0s linear 160ms}
.drawio-layout-running{opacity:1;visibility:visible;pointer-events:auto;transition:opacity 160ms ease,visibility 0s}
.drawio-layout-status{display:flex;align-items:center;gap:10px;padding:12px 17px;border:1px solid var(--ui-border,#e0e1e6);border-radius:12px;background:var(--ui-panel,#fff);color:var(--ui-text,#1c2024);box-shadow:0 4px 20px #0000000c;font:13px "Segoe UI","Microsoft YaHei",sans-serif}
.drawio-layout-spinner{width:16px;height:16px;box-sizing:border-box;border:2px solid var(--fm-viewport-line,#e0e1e6);border-top-color:var(--fm-viewport-accent,#5b5bd6);border-radius:50%;animation:drawio-viewport-spin .8s linear infinite;animation-play-state:paused}
.drawio-layout-running .drawio-layout-spinner{animation-play-state:running}
.drawio-viewport[data-appearance="dark"] .drawio-layout-overlay{background:rgba(25,25,25,.5)}
.drawio-viewport[data-appearance="dark"] .drawio-layout-status{background:#2b2b2b;border-color:#3a3a3a;color:#e1e1e1;box-shadow:0 4px 20px #0003}
@media(prefers-reduced-motion:reduce){.drawio-layout-overlay{transition:none}.drawio-layout-spinner{animation:none}}
</style>
