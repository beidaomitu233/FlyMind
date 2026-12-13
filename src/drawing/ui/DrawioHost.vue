<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watch,nextTick} from 'vue'
import {DrawioHostController,DrawioHostProtocolError,type HostPhase,type HostReady,type HostXML,type HostError,type HostSaveRequested} from '../engine/drawio-host/controller'
import {drawioHostURL} from '../engine/drawio-host/library'
import {applyDrawioAppearance,type DrawioAppearance} from '../engine/drawio-host/appearance'
import {applyBrowserFonts} from '../engine/browser-fonts'
import {hasUncommittedNativeText} from '../engine/drawio-host/editing'
import {installOrthogonalEditing} from '../engine/drawio-host/orthogonal-editing'
import {installTopicEditing,type InsertTopicMode,type TopicSelection} from '../engine/drawio-host/topic-editing'

const props=defineProps<{sessionKey:string;initialXML:string;title?:string;preview?:boolean;appearance?:DrawioAppearance;collaboration?:boolean;deferInitialLoadMs?:number}>()
const emit=defineEmits<{ready:[event:HostReady];xml:[event:HostXML];error:[event:HostError];saveRequested:[event:HostSaveRequested];historyRequested:[action:'undo'|'redo'];selectionChanged:[selection:TopicSelection];phase:[event:{sessionKey:string;phase:HostPhase}]}>()
// Each binding is immutable until explicit same-workspace loadDocument. Saving never reloads it.
let initial={sessionKey:props.sessionKey,initialXML:props.initialXML,title:props.title}
const iframe=ref<HTMLIFrameElement>(),src=ref<string>(),visible=ref(false),loadFailed=ref(false),attempt=ref(0)
let disposed=false,paintFrame:number|undefined,paintGeneration=0
let previewEditor:ReturnType<typeof installTopicEditing>
let previewSize:ResizeObserver|undefined
function cancelReveal(){
  previewSize?.disconnect()
  previewSize=undefined
  previewEditor=undefined
  paintGeneration++
  if(paintFrame!==undefined)cancelAnimationFrame(paintFrame)
  paintFrame=undefined
}
function applyAppearance(){const document=iframe.value?.contentDocument;if(document?.head){applyBrowserFonts(document);applyDrawioAppearance(document,props.appearance??'light')}}
let historyDocument:Document|undefined
let interactionUntil=0,pointerStarted=0
function pointerDown(){pointerStarted=Date.now();interactionUntil=Date.now()+300}
function pointerMove(event:PointerEvent){if(event.buttons)interactionUntil=Date.now()+300}
function pointerUp(){pointerStarted=0;interactionUntil=Date.now()+150}
function isInteracting(){return Date.now()<interactionUntil||!!pointerStarted&&Date.now()-pointerStarted<30000||hasUncommittedNativeText(()=>iframe.value?.contentDocument??null)}
function historyKey(event:KeyboardEvent){if(!visible.value||!(event.ctrlKey||event.metaKey)||event.altKey)return;const target=event.target as Element|null;if(target?.closest('input,textarea,[contenteditable="true"]'))return;const key=event.key.toLowerCase(),action=key==='z'?(event.shiftKey?'redo':'undo'):key==='y'?'redo':undefined;if(action){event.preventDefault();event.stopImmediatePropagation();emit('historyRequested',action)}}
function historyClick(event:MouseEvent){if(!visible.value)return;const target=(event.target as Element|null)?.closest('[title]'),title=target?.getAttribute('title')??'',action=/^(撤销|Undo)(?:\s|\(|$)/.test(title)?'undo':/^(重做|Redo)(?:\s|\(|$)/.test(title)?'redo':undefined;if(action){event.preventDefault();event.stopImmediatePropagation();emit('historyRequested',action)}}
function detachDocument(){historyDocument?.removeEventListener('keydown',historyKey,true);historyDocument?.removeEventListener('click',historyClick,true);historyDocument?.removeEventListener('pointerdown',pointerDown,true);historyDocument?.removeEventListener('pointermove',pointerMove,true);historyDocument?.removeEventListener('pointerup',pointerUp,true);historyDocument?.removeEventListener('pointercancel',pointerUp,true)}
function loaded(){applyAppearance();detachDocument();historyDocument=iframe.value?.contentDocument??undefined;historyDocument?.addEventListener('keydown',historyKey,true);historyDocument?.addEventListener('click',historyClick,true);historyDocument?.addEventListener('pointerdown',pointerDown,true);historyDocument?.addEventListener('pointermove',pointerMove,true);historyDocument?.addEventListener('pointerup',pointerUp,true);historyDocument?.addEventListener('pointercancel',pointerUp,true)}
function fitPreview(frame:HTMLIFrameElement){
  const doc=frame.contentDocument
  if(!doc?.head)return
  if(!doc.getElementById('flymind-preview')){
    const style=doc.createElement('style')
    style.id='flymind-preview'
    style.textContent=`
      .geToolbarContainer,.geMenubarContainer,.geTabContainer,.geFooterContainer,.geButtonContainer{display:none!important}
      .geDiagramContainer{inset:0!important;width:100%!important;height:100%!important;overflow:auto!important;scrollbar-width:none!important}
    `
    doc.head.append(style)
  }
  previewSize?.disconnect()
  previewSize=new ResizeObserver(([entry])=>{
    if(!disposed&&entry.target===iframe.value&&entry.contentRect.width&&entry.contentRect.height)previewEditor?.fitPreview()
  })
  previewSize.observe(frame)
}
function reveal(event:HostReady){
  applyAppearance()
  if(props.preview&&iframe.value)fitPreview(iframe.value)
  const generation=++paintGeneration
  paintFrame=requestAnimationFrame(()=>{paintFrame=requestAnimationFrame(()=>{paintFrame=undefined;if(disposed||generation!==paintGeneration)return;visible.value=true;loadFailed.value=false;emit('ready',event)})})
}
let controller:DrawioHostController|undefined
const receive=(event:MessageEvent)=>controller?.handle(event)
const report=(error:unknown)=>{if(!visible.value)loadFailed.value=true;emit('error',{sessionKey:initial.sessionKey,code:error instanceof DrawioHostProtocolError?error.code:'HOST_ERROR',message:error instanceof Error?error.message:String(error)})}
function boot(initializedEngine=false){
  if(disposed)return
  visible.value=false;loadFailed.value=false;cancelReveal()
  try{
    controller=new DrawioHostController({...initial,initializedEngine,browserFonts:true,requireDocumentIdentity:initial.initialXML.includes('fmDocumentId='),collaboration:props.collaboration,deferInitialLoadMs:props.deferInitialLoadMs,origin:window.location.origin,source:()=>iframe.value?.contentWindow,onPhase:phase=>emit('phase',{sessionKey:initial.sessionKey,phase}),
      post:(data,origin)=>{
        const frame=iframe.value
        if(!frame?.contentWindow)throw new Error('编辑器窗口不存在')
        if(data.startsWith('{"action":"configure",')||data.startsWith('{"action":"load",')){
          const doc=frame.contentDocument
          if(doc?.head)applyBrowserFonts(doc)
          installOrthogonalEditing(frame.contentWindow)
          const editor=installTopicEditing(frame.contentWindow,report,selection=>{if(visible.value)emit('selectionChanged',selection)})
          if(props.preview)previewEditor=editor
        }
        frame.contentWindow.postMessage(data,origin)
      },
      readViewport:()=>{const el=iframe.value?.contentDocument?.querySelector('.geDiagramContainer');if(!el||!Number.isFinite(el.scrollLeft)||!Number.isFinite(el.scrollTop))throw new DrawioHostProtocolError('VIEWPORT_UNAVAILABLE','当前画布不可读');return {scrollLeft:el.scrollLeft,scrollTop:el.scrollTop}},
      onReady:reveal,onXML:e=>emit('xml',e),onError:e=>{if(!visible.value){cancelReveal();loadFailed.value=true}emit('error',e)},onSaveRequested:e=>emit('saveRequested',e)})
    window.addEventListener('message',receive);if(initializedEngine)return;const url=new URL(drawioHostURL(window.location.origin,initial.initialXML));url.searchParams.set('tooltips','0');url.searchParams.set('dark','0');src.value=url.href
  }catch(error){report(error)}
}
onMounted(()=>{window.addEventListener('pointerup',pointerUp,true);boot()})
async function retryLoad(){if(disposed)return;cancelReveal();controller?.dispose();controller=undefined;visible.value=false;loadFailed.value=false;src.value=undefined;attempt.value++;await nextTick();boot()}
watch(()=>props.appearance,applyAppearance)
watch(()=>props.sessionKey,key=>{if(key!==initial.sessionKey){cancelReveal();visible.value=false;controller?.dispose();report(new DrawioHostProtocolError('SESSION_CHANGED','切图须以 sessionKey 作为组件 key 重新挂载'))}})
onBeforeUnmount(()=>{disposed=true;detachDocument();window.removeEventListener('pointerup',pointerUp,true);cancelReveal();window.removeEventListener('message',receive);controller?.dispose();controller=undefined})
async function loadDocument(input:{sessionKey:string;initialXML:string;title?:string}){
  if(!visible.value||disposed)throw new DrawioHostProtocolError('NOT_READY','引擎尚未就绪')
  cancelReveal();controller?.dispose();controller=undefined;initial={...input,title:input.title};boot(true)
}
function adoptInitialDocument(input:{sessionKey:string;initialXML:string;title?:string}){
  if(disposed||visible.value||!controller?.adoptInitialDocument(input))return false
  // Keep this component mounted under its engine key; only the immutable initial
  // binding changes. The subsequent props update then matches rather than being
  // misinterpreted as an external same-component document replacement.
  initial={...input,title:input.title}
  return true
}
const requireController=()=>{if(!controller)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪');return controller}
function topicEditor(){if(!visible.value)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪');const editor=installTopicEditing(iframe.value?.contentWindow,report);if(!editor)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪');return editor}
defineExpose({loadDocument,adoptInitialDocument,insertTopic:(mode:InsertTopicMode)=>topicEditor().insert(mode),selectNode:(id:string)=>topicEditor().selectNode(id),groupSelection:(ungroup=false)=>requireController().groupSelection(ungroup),getSelection:()=>requireController().getSelection(),mergeXML:(xml:string)=>requireController().mergeXML(xml),undo:()=>requireController().undo(),redo:()=>requireController().redo(),deleteSelectedBranch:()=>controller?controller.deleteSelectedBranch():Promise.reject(new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪')),captureXML:()=>controller?.captureXML()??Promise.reject(new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪')),
  applyRemoteXML:(fromXML:string,toXML:string)=>requireController().applyRemoteXML(fromXML,toXML),
  commitAndCaptureXML:()=>controller?.commitAndCaptureXML()??Promise.reject(new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪')),
  hasUncommittedText:()=>hasUncommittedNativeText(()=>iframe.value?.contentDocument??null),
  isInteracting,
  fit:()=>{try{if(!controller)throw new DrawioHostProtocolError('NOT_READY','编辑器尚未就绪');controller.fit()}catch(error){report(error)}}})
</script>

<template>
  <div class="drawio-host-surface" :class="{'drawio-preview':preview}" :data-appearance="appearance??'light'" :aria-busy="!visible&&!loadFailed">
    <iframe :key="attempt" ref="iframe" :src="src" @load="loaded" class="drawio-host" :class="{'drawio-host-pending':!visible}" :aria-hidden="!visible" :inert="!visible" :tabindex="visible?undefined:-1" title="FlyMind 原生图形编辑器" referrerpolicy="same-origin" />
    <button v-if="loadFailed&&!visible" class="drawio-host-retry" @click="retryLoad">重新加载画布</button>
  </div>
</template>

<style scoped>
.drawio-host-surface{position:relative;display:flex;flex:1;min-width:0;min-height:360px;height:100%;background:var(--fm-host-bg,#f5f6fa)}
.drawio-host-pending{visibility:hidden!important;pointer-events:none!important}
.drawio-host-retry{position:absolute;inset:50% auto auto 50%;transform:translate(-50%,-50%);border:1px solid #e1e5ed;border-radius:7px;background:var(--fm-host-popup,#fff);padding:8px 12px;color:var(--fm-host-text,#747f94);font:12px "Segoe UI","Microsoft YaHei",sans-serif;cursor:pointer}
.drawio-host { flex:1; display:block; width:100%; height:100%; min-height:360px; border:0; background:#fff; }
.drawio-preview,.drawio-preview .drawio-host{min-height:0;min-width:0}
.drawio-preview{height:auto;align-items:stretch}
.drawio-preview .drawio-host{position:absolute;inset:0}
.drawio-host-surface[data-appearance="dark"]{--fm-host-bg:#212121;--fm-host-popup:#2b2b2b;--fm-host-text:#b6b6b6}
</style>
