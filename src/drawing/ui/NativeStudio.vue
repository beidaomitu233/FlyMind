<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,shallowRef,reactive,nextTick} from 'vue'
import {onBeforeRouteLeave,useRoute,useRouter} from 'vue-router'
import DrawioViewport from './DrawioViewport.vue'
import DrawioHost from './DrawioHost.vue'
import NativeImportDialog from './NativeImportDialog.vue'
import NativeActivityDialog from './NativeActivityDialog.vue'
import DiagramOutline from './DiagramOutline.vue'
import StructureFields from './StructureFields.vue'
import StudioAssistant from './StudioAssistant.vue'
import {NativeClient,type AssistantPreview} from '../services/native-client'
import {NativeExportController,type ExportFormat,type ExportView} from '../services/native-export-controller'
import {IndexedDbDraftRepository,NativeDraftError,draftKey,recoveryDownload} from '../services/native-drafts'
import {NativeSaveSession,type NativeSessionOptions} from '../state/native-session'
import {NativeTextDrafts,snapshotNativeContentFields} from '../state/native-text-drafts'
import {NativeApiError,nativeRecordIdentity,type NativeDraft,type NativeMetadata,type NativeRecoveryDownload,type NativeSessionSnapshot,type NativeImportRequest,type NativeImportPreview} from '../services/native-types'
import type {DiagramContent,DiagramKind,NodeKind} from '../core/model'
import type {NativeCanvasCell,NativeBusinessMapping} from '../engine/types'
import {sampleFor,blankDocument} from '../core/samples'
import {technicalReferenceContent} from '../core/technical-sample'
import {extractContent} from '../core/layers'
import {MAX_IMPORT_SOURCE_BYTES,MAX_NATIVE_REQUEST_BYTES} from '../services/native-capabilities'
import './native-studio.css'
import './studio.css'
import './studio-appearance.css'
import {readStudioAppearance,persistStudioAppearance,type StudioAppearance} from '../state/studio-appearance'
import WorkspaceSidebar from './WorkspaceSidebar.vue'
import Icon from './Icon.vue'
import FlyMindDocumentation from './FlyMindDocumentation.vue'
import FlyMindWelcome from './FlyMindWelcome.vue'
import FlyMindOnboarding from './FlyMindOnboarding.vue'
import FlyMindAgentConnect from './FlyMindAgentConnect.vue'
import {emptyOnboarding,readOnboarding,writeOnboarding,finishOnboardingStep,skipRemainingOnboarding,hasAlternatingEdits,type OnboardingProgress,type OnboardingStep} from '../state/onboarding'
import './welcome-onboarding.css'
import DiagramPreview from './DiagramPreview.vue'
import type {DiagramOperation} from '../core/operations'
import type {SidebarAdapter,SidebarTrash} from '../services/sidebar-adapter'
import {commitCloudCollaboration,subscribeCloudCollaboration} from '../services/cloud-collaboration'
import {mergeNativeSnapshots} from '../engine/collaboration/merge'
import {sameNativeState} from '../engine/collaboration/state'
import type {NativeDrawingRecord,NativeTransport,NativeRecord} from '../services/native-types'
import {activeTopicEditor,readMindmapCollapsedIds} from '../engine/drawio-host/topic-editing'
import {useDialogFocus,isEditableTarget,isInsideDialog,isKeyboardClick,hasOpenStudioDialog} from './use-dialog-focus'

const props=withDefaults(defineProps<{apiBase?:string;clientOptions?:{fetch?:typeof fetch;bootstrapSession?:boolean};draftRepository?:IndexedDbDraftRepository;readOnly?:boolean;interactionLocked?:boolean;collaborationUserId?:string;onboardingKey?:string;teamId?:string;canInviteTeam?:boolean}>(),{apiBase:'',readOnly:false})
const emit=defineEmits<{'team-action':[action:'create'|'members']}>()
function initialTour(){try{return readOnboarding(props.onboardingKey??'local',localStorage)}catch{return emptyOnboarding()}}
const onboarding=ref(initialTour()),tourOpen=ref(false),agentConnectOpen=ref(false),tourMessage=ref(''),tourWorking=ref(false)
let resumeTourAfterCreate=false
function setTour(value:OnboardingProgress){onboarding.value=value;try{writeOnboarding(props.onboardingKey??'local',value,localStorage)}catch{tourMessage.value='引导进度未能保存在此浏览器；图形数据不受影响。'}}
function startTour(){documentationOpen.value=false;tourMessage.value='';setTour({...onboarding.value,seen:true});tourOpen.value=true}
function finishTourStep(step:OnboardingStep){setTour(finishOnboardingStep(onboarding.value,step,'completed'))}
function skipTourStep(step:OnboardingStep){setTour(finishOnboardingStep(onboarding.value,step,'skipped'))}
function laterTour(){setTour(skipRemainingOnboarding(onboarding.value));tourOpen.value=false}
function openAgentConnect(){if(busy.value||viewportLoading.value)return;documentationOpen.value=false;tourOpen.value=false;agentConnectOpen.value=true}
function agentConfirmed(){agentConnectOpen.value=false;finishTourStep('connect');tourOpen.value=true}
function onboardingTeamSucceeded(){finishTourStep('team')}
async function teamEntry(action:'create'|'members'='members'){
 tourOpen.value=false
 if(props.teamId){emit('team-action',action);return}
 if(await validateLeave())await router.push({path:'/cloud'})
}
async function tourAction(action:'create'|'connect'|'verify'|'create-team'|'members'){
 if(action==='create'){if(props.readOnly||busy.value)return;resumeTourAfterCreate=true;tourOpen.value=false;openNew(null)}
 else if(action==='connect')openAgentConnect()
 else if(action==='create-team'||action==='members')await teamEntry(action==='create-team'?'create':'members')
 else if(client&&currentId.value&&props.collaborationUserId){tourWorking.value=true;tourMessage.value='';try{const id=currentId.value,page=await client.activity({diagramId:id,limit:100});if(id!==currentId.value)return;if(hasAlternatingEdits(page.items,id,props.collaborationUserId)){finishTourStep('alternate');tourMessage.value='已找到这张图的人工与 MCP 实际提交记录。'}else tourMessage.value='尚未找到这张图的人工与 MCP 两次已保存修改，请完成后再检查。'}catch(error){tourMessage.value=error instanceof Error?error.message:String(error)}finally{tourWorking.value=false}}
 else tourMessage.value='请先打开云端空间中的同一张图形。'
}
const identitySuspended=ref(false)
let suspension:Promise<void>|undefined
const collaborationApplying=ref(false),collaborationState=ref('')
const editorSafetyPaused=ref(false)
let collaborationAbort:AbortController|undefined,remotePending:NativeDrawingRecord|undefined,remoteTimer:ReturnType<typeof setTimeout>|undefined
let lastCloudRecovery=0
const appearance=ref<StudioAppearance>(readStudioAppearance())
function setAppearance(value:StudioAppearance){appearance.value=value;persistStudioAppearance(value)}
const newOpen=ref(false),useExample=ref(false),newGroupId=ref<string|null>(null),exportOpen=ref(false),recoveriesOpen=ref(false)
const exportTransparent=ref(false),exportScale=ref(1)
const newTitle=ref('新建流程图'),documentationOpen=ref(false)
const sidebarGroups=ref<Array<{id:string;name:string;revision?:number;parentId?:string|null}>>([]),sidebarTrash=ref<SidebarTrash[]>([])
const repository=props.draftRepository??new IndexedDbDraftRepository()
const route=useRoute(),router=useRouter()
let client:NativeClient|undefined,session:NativeSaveSession|undefined,timer:ReturnType<typeof setTimeout>|undefined,draftTimer:ReturnType<typeof setTimeout>|undefined
let saveTask:Promise<void>|undefined
const rootId=ref(''),items=ref<NativeMetadata[]>([]),drafts=shallowRef<NativeDraft[]>([]),snapshot=shallowRef<NativeSessionSnapshot>(),host=ref<InstanceType<typeof DrawioViewport>>()
const switching=ref(false),viewportLoading=ref(true),displayTarget=shallowRef<NativeMetadata>()
let pendingOpen:NativeMetadata|undefined,openWorker:Promise<void>|undefined
let activeReadyWaiter:{key:string;resolve:()=>void;reject:(error:Error)=>void}|undefined
let viewDisposed=false,transitionGeneration=0
let activeOpenAbort:AbortController|undefined,activeOpenDiagramId:string|undefined,cancelTargetPaint:(()=>void)|undefined
function invalidateTransitions(){
  transitionGeneration++
  activeOpenAbort?.abort()
  activeOpenAbort=undefined
  activeOpenDiagramId=undefined
  return transitionGeneration
}
const sessionKey=ref(''),initialXML=ref(''),title=ref(''),message=ref(''),busy=ref(false),enabled=ref(false),ready=ref(false),captureFailed=ref(false)
const textDrafts=reactive(new NativeTextDrafts())
const kindLabels:Record<DiagramKind,string>={swimlane:'泳道',flowchart:'流程图',architecture:'架构图',mindmap:'脑图',dataflow:'数据流图',technical:'技术架构图'}
const supportedKinds=ref<DiagramKind[]>([]),createKind=ref<DiagramKind>('swimlane'),importsDialog=ref<InstanceType<typeof NativeImportDialog>>(),importPending=ref(false)
const activityDialog=ref<InstanceType<typeof NativeActivityDialog>>()
function openImport(group:string|null=null){if(!props.readOnly&&enabled.value)importsDialog.value?.show(group)}
function dropImport(event:DragEvent,group:string|null){if(!props.readOnly)void importsDialog.value?.dropped(event,group)}
async function openImported(id:string){
  try{
    await refreshList()
    const item=items.value.find(i=>i.id===id)
    if(!item)throw new Error('图形已导入，请刷新列表后重新打开。')
    await open(item)
  }catch(error){fail(error)}
}
const currentId=computed(()=>snapshot.value?.diagramId)
const currentKind=computed(()=>items.value.find(item=>item.id===currentId.value)?.kind),deletingBranch=ref(false)
const currentMode=computed(()=>items.value.find(item=>item.id===currentId.value)?.mode)
const displayId=computed(()=>displayTarget.value?.id??currentId.value),displayKind=computed(()=>displayTarget.value?.kind??(!displayTarget.value?currentKind.value:undefined)),displayMode=computed(()=>displayTarget.value?.mode??(!displayTarget.value?currentMode.value:undefined)),displayTitle=computed(()=>displayTarget.value?.title??title.value)
type MappingRole=''|'decoration'|'title'|'node'|'edge'|'parent-edge'|'lane'|'phase'|'group'
type MappingRow=NativeCanvasCell&{role:MappingRole;businessId:string;nodeKind:NodeKind|'';label:string;laneId:string;phaseId:string;groupId:string;parentId:string;sourceId:string;targetId:string;childId:string;edgeKind:'flow'|'feedback';groupKind:'layer'|'governance'}
const mappingOpen=ref(false),mappingEnabled=ref(false),mappingRows=ref<MappingRow[]>([]),mappingKind=ref<DiagramKind>('flowchart'),mappingRevision=ref(0),mappingPreview=shallowRef<{nodes:number;edges:number;quality:{score:number;passed:boolean;issues:unknown[]}}>(),mappingSubmitted=ref(false)
const mappingNodeKinds:NodeKind[]=['task','decision','start','end','module','topic','card','note']
let pendingMapping:{id:string;input:{mapping:NativeBusinessMapping;expectedRevision:number;requestId:string}}|undefined

const exportView=ref<ExportView>({phase:'idle',message:''})
let exportController:NativeExportController|undefined
const layoutEnabled=ref(false),orientation=ref<'vertical'|'horizontal'>('vertical'),groupMenuOpen=ref(false)
const layoutLoading=ref(false),layoutLoadingLabel=ref('正在自动排版…')
type LayoutRequest=Parameters<NativeClient['configureRendering']>[1]
type DrawingCheckpoint={before:number;after:number;beforeXML:string;afterXML:string;content?:boolean}
const layoutConfirmation=shallowRef<{sessionKey:string;orientation?:'vertical'|'horizontal';preview?:{xml:string;input:LayoutRequest}}>()
const layoutPreviewHost=ref<InstanceType<typeof DrawioHost>>()
const layoutPreviewReady=ref(false)
let pendingRendering:{id:string;input:LayoutRequest;record?:import('../services/native-types').NativeRecord;beforeXML:string}|undefined
let drawingUndo:DrawingCheckpoint[]=[],drawingRedo:DrawingCheckpoint[]=[]
function rememberChange(change:DrawingCheckpoint){
  drawingRedo=[]
  drawingUndo.push(change)
  let size=0
  for(let i=drawingUndo.length-1;i>=0;i--){
    size+=drawingUndo[i].beforeXML.length+drawingUndo[i].afterXML.length
    if(drawingUndo.length-i>30||size>8_000_000&&i<drawingUndo.length-1){drawingUndo.splice(0,i+1);break}
  }
}
let pendingRestore:{direction:'undo'|'redo';input:Parameters<NativeClient['restoreRendering']>[1];record?:import('../services/native-types').NativeRecord}|undefined
function changeOrientation(event:Event){
  const select=event.target as HTMLSelectElement,next=select.value as 'vertical'|'horizontal'
  select.value=orientation.value
  requestLayout(next)
}
function requestLayout(nextOrientation?:'vertical'|'horizontal'){
  if(!session||!ready.value||busy.value||!layoutEnabled.value||layoutConfirmation.value||pendingRestore)return
  if(nextOrientation&&nextOrientation===orientation.value)return
  if(pendingRendering){void configureLayout();return}
  layoutPreviewReady.value=false;layoutConfirmation.value={sessionKey:sessionKey.value,...(nextOrientation?{orientation:nextOrientation}:{})}
}
async function previewLayout(reroute=false){
  const request=layoutConfirmation.value
  const active=session
  if(!request||request.preview||!client||!active||busy.value||pendingContent||request.sessionKey!==sessionKey.value)return
  busy.value=true;layoutLoading.value=true;layoutLoadingLabel.value='正在生成排版预览…';clearTimeout(timer)
  try{
    await saveTask;await capture(true);await active.flush()
    if(active!==session||request!==layoutConfirmation.value)return
    const input:LayoutRequest={rendering:reroute?{reroute:true}:{relayout:true,...(request.orientation?{orientation:request.orientation}:{})},expectedRevision:active.snapshot().baseRevision,requestId:crypto.randomUUID()}
    const preview=await client.previewRendering(active.diagramId,{expectedRevision:input.expectedRevision,rendering:input.rendering})
    if(active===session&&request===layoutConfirmation.value){layoutConfirmation.value={...request,preview:{xml:preview.rendering.engine.xml,input}};message.value=''}
  }catch(error){if(active===session){layoutConfirmation.value=undefined;fail(error)}}finally{busy.value=false;layoutLoading.value=false}
}
async function confirmLayout(){
  const request=layoutConfirmation.value,active=session
  if(!request?.preview||!layoutPreviewReady.value||request.sessionKey!==sessionKey.value||!active||busy.value)return
  if(active.snapshot().baseRevision!==request.preview.input.expectedRevision||active.snapshot().dirty){layoutConfirmation.value=undefined;fail(new Error('图形在预览后有新修改，请重新预览'));return}
  pendingRendering={id:active.diagramId,input:request.preview.input,beforeXML:active.snapshot().latestXML}
  layoutConfirmation.value=undefined
  await configureLayout()
}
async function configureLayout(){
  if(pendingContent){message.value='请先确认当前属性修改，再自动排版。';return}
  if(!client||!session||!host.value||busy.value||!ready.value||!layoutEnabled.value||!pendingRendering)return
  const active=session,bridge=host.value,key=sessionKey.value
  const requestedOrientation=pendingRendering.input.rendering.orientation
  layoutLoadingLabel.value=requestedOrientation?`正在切换为${requestedOrientation==='horizontal'?'横向':'纵向'}排版…`:'正在自动排版…'
  busy.value=true;layoutLoading.value=true;clearTimeout(timer)
  const stillActive=()=>!viewDisposed&&!identitySuspended.value&&active===session&&key===sessionKey.value
  try{
    await paintViewport()
    if(!stillActive())return
    await saveTask
    const request=pendingRendering
    if(request.id!==active.diagramId)throw new Error('请先确认上一图形的排版结果')
    request.record??=await client.configureRendering(request.id,request.input)
    if(!stillActive())return
    await bridge.mergeXML(request.record.document.rendering.engine.xml)
    if(!stillActive())return
    const afterXML=await bridge.captureXML()
    await active.adoptCommitted(request.record,request.input.expectedRevision,afterXML)
    orientation.value=request.record.document.rendering.preferences.orientation??'vertical';propertyContent.value=request.record.document.content
    // The public load ACK precedes paint. Keep feedback over the retained frame
    // until the new native document has had two animation frames to render.
    await paintViewport()
    if(!stillActive())return
    if(request.record.revision!==request.input.expectedRevision){rememberChange({before:request.input.expectedRevision,after:request.record.revision,beforeXML:request.beforeXML,afterXML})}
    pendingRendering=undefined;await refreshList();message.value=''
  }catch(error){if(stillActive())fail(error);if(error instanceof NativeApiError&&!error.uncertain&&!pendingRendering?.record)pendingRendering=undefined}
  finally{layoutLoading.value=false;busy.value=false}
}
async function restoreDrawing(direction:'undo'|'redo'){
  const stack=direction==='undo'?drawingUndo:drawingRedo,checkpoint=stack.at(-1),active=session,bridge=host.value
  if(!client||!active||!bridge||!checkpoint)return false
  if(pendingRestore&&pendingRestore.direction!==direction)return true
  if(!pendingRestore){
    const current=await bridge.captureXML(),expected=direction==='undo'?checkpoint.afterXML:checkpoint.beforeXML
    if(!sameNativeState(current,expected))return false
    await active.edit(current);await active.flush()
    if(active!==session||active.snapshot().dirty||active.snapshot().status!=='ready')throw new Error('当前编辑尚未保存，请稍后重试。')
    pendingRestore={direction,input:{sourceRevision:direction==='undo'?checkpoint.before:checkpoint.after,expectedRevision:active.snapshot().baseRevision,requestId:crypto.randomUUID()}}
  }
  const request=pendingRestore
  try{
    request.record??=await (checkpoint.content?client.restoreContent(active.diagramId,request.input):client.restoreRendering(active.diagramId,request.input))
    if(active!==session||viewDisposed)return true
    await bridge.mergeXML(request.record.document.rendering.engine.xml)
    const xml=await bridge.captureXML()
    await active.adoptCommitted(request.record,request.input.expectedRevision,xml)
    if(direction==='undo')checkpoint.beforeXML=xml;else checkpoint.afterXML=xml
    stack.pop();(direction==='undo'?drawingRedo:drawingUndo).push(checkpoint)
    orientation.value=request.record.document.rendering.preferences.orientation??'vertical';propertyContent.value=request.record.document.content
    title.value=request.record.document.content.title;rememberRecord(request.record)
    pendingRestore=undefined;message.value='';await refreshList()
  }catch(error){if(error instanceof NativeApiError&&!error.uncertain&&!request.record)pendingRestore=undefined;throw error}
  return true
}
async function groupSelection(ungroup=false){
  groupMenuOpen.value=false
  if(pendingRendering||pendingRestore||pendingContent){message.value='请先确认当前内容或排版提交，再组合元素。';return}
  if(!session||!host.value||busy.value||!ready.value)return
  const active=session,key=sessionKey.value;busy.value=true
  try{const xml=await host.value.groupSelection(ungroup);if(active===session&&key===sessionKey.value){await active.edit(xml);await active.flush()}}catch(error){if(active===session)fail(error)}finally{busy.value=false}
}
const status=computed(()=>{
  const s=snapshot.value
  if(viewportLoading.value)return switching.value?'正在切换':'读取中'
  if(layoutLoading.value)return layoutLoadingLabel.value
  if(!enabled.value)return 'Native pilot 未启用'
  if(!s)return '选择或创建图形'
  if(!ready.value)return '编辑器加载中'
  if(props.readOnly)return '只读'
  if(captureFailed.value)return '尚未成功捕获编辑，请保留当前窗口'
  if(!s.backedUp)return '本机草稿未备份，请下载恢复数据'
  return ({ready:'已保存',dirty:'待保存 · 本机草稿已保留',saving:'保存中 · 本机草稿已保留',offline:'提交未确认 · 可精确重试',conflict:'版本冲突 · 已保留本机草稿',deleted:'远端已删除 · 已保留本机草稿',invalid:'文档校验失败 · 可继续修正', 'draft-error':'本机草稿未备份',closed:'会话已关闭'})[s.status]
})
function fail(error:unknown){message.value=error instanceof Error?error.message:String(error)}
async function deleteCurrentBranch(){
  if(currentKind.value!=='mindmap'||!host.value||!ready.value||busy.value||deletingBranch.value)return
  if(!window.confirm('删除当前选中的主题及其全部后代？此操作会保存为新修订，可在当前原生会话中撤销。'))return
  const activeHost=host.value,active=session,key=sessionKey.value;deletingBranch.value=true
  // Leave native XML/autosave events enabled. Host owns actual selection and
  // descendants; this page neither traverses content nor issues a server delete.
  try{const xml=await activeHost.deleteSelectedBranch();if(active&&active===session&&key===sessionKey.value){await active.edit(xml);await active.flush()}}catch(error){if(key===sessionKey.value)fail(error)}finally{deletingBranch.value=false}
}
async function openMapping(){
  if(!client||!session||currentMode.value!=='canvas-only'||busy.value)return
  const active=session;busy.value=true
  try{await capture(true);await active.flush();const value=await client.canvasMappingCells(active.diagramId);if(active!==session)return;mappingRevision.value=value.revision;mappingEnabled.value=value.enabled;mappingRows.value=value.cells.map(cell=>({...cell,role:'',businessId:'',nodeKind:'',label:cell.label,laneId:'',phaseId:'',groupId:'',parentId:'',sourceId:'',targetId:'',childId:'',edgeKind:'flow',groupKind:'layer'}));mappingPreview.value=undefined;pendingMapping=undefined;mappingSubmitted.value=false;mappingOpen.value=true}catch(error){fail(error)}finally{busy.value=false}
}
function mappingChanged(){if(!mappingSubmitted.value){mappingPreview.value=undefined;pendingMapping=undefined}}
function mappingDecorations(){if(mappingSubmitted.value)return;mappingRows.value.forEach(row=>{if(!row.role)row.role='decoration'});mappingChanged()}
function mappingInput():NativeBusinessMapping{
  const result:NativeBusinessMapping={kind:mappingKind.value,nodes:[],edges:[],decorations:[]},optional=(row:MappingRow)=>({...row.laneId?{laneId:row.laneId}:{},...row.phaseId?{phaseId:row.phaseId}:{},...row.groupId?{groupId:row.groupId}:{},...row.parentId?{parentId:row.parentId}:{}})
  for(const row of mappingRows.value){if(!row.role)throw new Error('请为每个原生元素明确选择业务用途或装饰');const label=row.label?{label:row.label}:{}
    if(row.role==='decoration')result.decorations!.push(row.cellId)
    else if(row.role==='title'){if(result.titleCellId)throw new Error('只能绑定一个文档标题');result.titleCellId=row.cellId}
    else if(row.role==='node'){if(!row.businessId||!row.nodeKind)throw new Error('业务节点需要明确ID和类型');result.nodes.push({cellId:row.cellId,node:{id:row.businessId,kind:row.nodeKind,...label,...optional(row)}})}
    else if(row.role==='edge'){if(!row.businessId||!row.sourceId||!row.targetId)throw new Error('业务连接需要ID及源/目标业务ID');result.edges.push({cellId:row.cellId,edge:{id:row.businessId,source:row.sourceId,target:row.targetId,kind:row.edgeKind,...label}})}
    else if(row.role==='parent-edge'){if(!row.childId)throw new Error('父子线需要明确子主题业务ID');(result.parentEdges??=[]).push({cellId:row.cellId,childId:row.childId})}
    else{if(!row.businessId)throw new Error('容器需要明确业务ID');if(row.role==='lane')(result.lanes??=[]).push({cellId:row.cellId,id:row.businessId,...label});else if(row.role==='phase')(result.phases??=[]).push({cellId:row.cellId,id:row.businessId,...label});else(result.groups??=[]).push({cellId:row.cellId,id:row.businessId,kind:row.groupKind,...label})}
  }return result
}
async function previewMapping(){if(!client||!session||!mappingEnabled.value||busy.value||mappingSubmitted.value)return;try{const input={mapping:mappingInput(),expectedRevision:mappingRevision.value,requestId:crypto.randomUUID()},value=await client.previewCanvasMapping(session.diagramId,{mapping:input.mapping,expectedRevision:input.expectedRevision});mappingPreview.value=value;pendingMapping={id:session.diagramId,input}}catch(error){fail(error)}}
async function confirmMapping(){
  if(!client||!pendingMapping||busy.value)return
  if(!mappingSubmitted.value&&!window.confirm('将当前仅画布文档转换为业务图形并新增修订？转换前原稿保留在历史中。'))return
  const request=pendingMapping;busy.value=true;mappingSubmitted.value=true
  try{const record=await client.mapCanvas(request.id,request.input);await session?.close();session=undefined;mappingOpen.value=false;mappingPreview.value=undefined;pendingMapping=undefined;mappingSubmitted.value=false;await refreshList();activate(await NativeSaveSession.open(options(request.id)),nativeRecordIdentity(record).title)}catch(error){if(error instanceof NativeApiError&&!error.uncertain)mappingSubmitted.value=false;fail(error)}finally{busy.value=false}
}
function closeMapping(){if(!mappingSubmitted.value&&!busy.value){mappingOpen.value=false;mappingPreview.value=undefined;pendingMapping=undefined}}
function downloadMapping(){try{download({filename:'flymind-business-mapping.json',mimeType:'application/json',contents:JSON.stringify({diagramId:currentId.value,baseRevision:mappingRevision.value,mapping:mappingInput()},null,2)})}catch(error){fail(error)}}
async function refreshDrafts(){try{drafts.value=(await repository.list()).sort((a,b)=>b.updatedAt-a.updatedAt)}catch(error){fail(error)}}
let listVersion=0
async function refreshList(){
  if(!client)return
  const version=++listVersion
  const [files,groups,trash]=await Promise.allSettled([client.list(),client.groups(),client.trash()])
  if(version!==listVersion||identitySuspended.value||viewDisposed)return
  if(files.status==='rejected')throw files.reason
  items.value=files.value
  if(groups.status==='fulfilled')sidebarGroups.value=groups.value.groups
  if(trash.status==='fulfilled')sidebarTrash.value=trash.value.diagrams
  if(groups.status==='rejected'||trash.status==='rejected')message.value='分组或回收站暂时不可用，请刷新重试。'
}
async function organize(path:string,method:string,input?:unknown){if(props.readOnly)return false;if(!client)return false;try{await client.organization(path,method,input);message.value='';await refreshList();return true}catch(error){fail(error);return false}}
function updateDiagramQuery(id?:string){const query={...route.query};if(id)query.diagram=id;else delete query.diagram;void router.replace({query}).catch(fail)}
async function nativeAction(action:'undo'|'redo'|'fit'){
 if(collaborationApplying.value||busy.value||props.readOnly&&action!=='fit'||pendingRendering||layoutConfirmation.value||pendingContent)return
 const guarded=action!=='fit'
 if(guarded){collaborationApplying.value=true;clearTimeout(timer)}
 try{if(!host.value||!ready.value)throw new Error('编辑器尚未就绪');if(guarded){await saveTask;if(await restoreDrawing(action))return}await host.value[action]();if(guarded){await capture();if(session?.snapshot().dirty)timer=setTimeout(()=>void save(),700)}}catch(error){if((error as {code?:string})?.code==='REMOTE_UNDO_RESTORE_FAILED')editorSafetyPaused.value=true;fail(error)}finally{if(guarded)collaborationApplying.value=false}
}
function openNew(group:string|null,kind?:DiagramKind){
  if(props.readOnly||busy.value||!enabled.value)return
  newGroupId.value=sidebarGroups.value.some(g=>g.id===group)?group:null
  createKind.value=kind??(supportedKinds.value.includes('flowchart')?'flowchart':supportedKinds.value[0])
  newTitle.value='新建'+kindLabels[createKind.value]
  useExample.value=false;createError.value='';newOpen.value=true
  void nextTick(()=>{newName.value?.focus();newName.value?.select()})
}
function closeCreate(){
  if(busy.value)return
  newOpen.value=false
  if(resumeTourAfterCreate){resumeTourAfterCreate=false;tourOpen.value=true}
}
const newName=ref<HTMLInputElement>(),createError=ref(''),startupFailed=ref(false),sidebarHidden=ref(window.innerWidth<680)
let pendingCreation:{key:string;content:DiagramContent;requestId:string;record?:NativeRecord}|undefined
function rememberRecord(record:NativeDrawingRecord){
  const identity=nativeRecordIdentity(record)
  const {format,revision,createdAt,savedAt,workspaceGroupId}=record
  items.value=[{...identity,format,revision,createdAt,savedAt,workspaceGroupId,updatedAt:savedAt,deletedAt:null},...items.value.filter(i=>i.id!==identity.id)]
}
async function showCreated(record:NativeRecord){
  rememberRecord(record)
  const {id,title}=record.document.content
  const next=await NativeSaveSession.open(options(id),record)
  if(window.innerWidth<680)sidebarHidden.value=true
  await activatePrepared(next,title)
  setTour({...onboarding.value,diagramId:id});finishTourStep('create')
  void refreshList().catch(fail)
}
async function createNamed(){
  const name=newTitle.value.trim(),kind=createKind.value
  if(!client||busy.value||props.readOnly||!name||name.length>160)return
  busy.value=true;createError.value=''
  try{
    if(!await validateLeave()){createError.value=message.value||'请先完成当前图形的保存。';return}
    const key=JSON.stringify([kind,name,useExample.value,newGroupId.value])
    if(pendingCreation?.key!==key){
      const example=kind==='technical'&&useExample.value?technicalReferenceContent():extractContent(useExample.value?sampleFor(kind):blankDocument(kind))
      const content:DiagramContent={...example,schemaVersion:1,id:crypto.randomUUID(),title:name}
      if(kind==='mindmap'&&!useExample.value&&name!=='新建脑图')content.nodes[0].label=name
      pendingCreation={key,content,requestId:crypto.randomUUID()}
    }
    const request=pendingCreation
    request.record??=await client.create({content:request.content,requestId:request.requestId,workspaceGroupId:newGroupId.value})
    await showCreated(request.record)
    pendingCreation=undefined;newOpen.value=false
    if(resumeTourAfterCreate){resumeTourAfterCreate=false;tourOpen.value=true}
  }catch(error){
    createError.value=(pendingCreation?.record?'图形已保存，打开失败。重试会打开同一张图。':'')+(error instanceof Error?error.message:String(error))
    if(error instanceof NativeApiError&&!error.uncertain&&!pendingCreation?.record)pendingCreation=undefined
  }finally{if(viewportLoading.value)rollbackTarget();busy.value=false}
}
async function goHome(){
  if(busy.value||switching.value)return
  busy.value=true
  try{
    if(!await leaveCurrent())return
    exportController?.reset();displayTarget.value=undefined;inspectorOpen.value=false;assistantOpen.value=false;outlineOpen.value=false
    propertyContent.value=undefined;title.value='';initialXML.value='';message.value=''
    updateDiagramQuery()
  }finally{busy.value=false}
}
function selectCreateKind(kind:DiagramKind){if(newTitle.value==='新建'+kindLabels[createKind.value])newTitle.value='新建'+kindLabels[kind];createKind.value=kind}
const inspectorOpen=ref(false),propertyContent=shallowRef<DiagramContent>(),propertyId=ref(''),propertyNode=computed(()=>propertyContent.value?.nodes.find(n=>n.id===propertyId.value))
function textKey(field:string,nodeId?:string,diagramId=currentId.value){return (diagramId??'')+'\n'+JSON.stringify([nodeId??'',field])}
function propertyText(field:'label'|'items'|'badge'|'description'|'technology'){
  const node=propertyNode.value,value=node?.[field]
  return textDrafts.read(textKey(field,node?.id),Array.isArray(value)?value.join('\n'):value??'')
}
function inputProperty(field:'label'|'items'|'badge'|'description'|'technology',event:Event){if(propertyNode.value)textDrafts.write(textKey(field,propertyNode.value.id),(event.target as HTMLInputElement).value)}
let pendingContent:{id:string;operations:DiagramOperation[];expectedRevision:number;requestId:string;record?:NativeDrawingRecord;assistant?:boolean;beforeXML:string;fields:Array<{key:string;value:string}>}|undefined
const inspectorTab=ref<'node'|'structure'>('node')
const nodeLabels:Record<string,string>={task:'操作步骤',decision:'判断',start:'开始',end:'结束',note:'独立文字',module:'模块',card:'卡片',topic:'主题'}
const eligibleParents=computed(()=>{
  const nodes=propertyContent.value?.nodes??[],children=new Map<string,string[]>()
  for(const n of nodes)if(n.parentId)children.set(n.parentId,[...(children.get(n.parentId)??[]),n.id])
  const excluded=new Set([propertyId.value])
  for(const id of excluded)for(const child of children.get(id)??[])excluded.add(child)
  return nodes.filter(n=>n.kind==='topic'&&!excluded.has(n.id))
})
function showOutline(){
  if(!ready.value||!currentKind.value)return
  outlineOpen.value=!outlineOpen.value
  assistantOpen.value=false;inspectorOpen.value=false
}
function dismissMenus(event:Event){
  if(!(event.target instanceof Element)||!event.target.closest('.studio-export-wrap')){
    exportOpen.value=false;groupMenuOpen.value=false
  }
}
// Modal focus behavior (TASK-020): capture the invoker, keep Tab inside the
// topmost dialog and restore focus on close. The create input keeps its
// existing explicit focus/select in openNew, so the trap must not re-focus.
const createPanel=ref<HTMLElement>(),layoutPanel=ref<HTMLElement>(),recoveriesPanel=ref<HTMLElement>(),mappingPanel=ref<HTMLElement>()
useDialogFocus(newOpen,createPanel,{autoFocus:false,onEscape:()=>closeCreate()})
useDialogFocus(computed(()=>!!layoutConfirmation.value),layoutPanel,{onEscape:()=>{layoutConfirmation.value=undefined}})
useDialogFocus(recoveriesOpen,recoveriesPanel,{onEscape:()=>{recoveriesOpen.value=false}})
useDialogFocus(mappingOpen,mappingPanel,{onEscape:()=>closeMapping()})
const exportTrigger=ref<HTMLButtonElement>(),exportMenu=ref<HTMLElement>(),groupTrigger=ref<HTMLButtonElement>(),groupMenuPanel=ref<HTMLElement>()
const exportAvailable=computed(()=>!!(displayId.value&&sessionKey.value&&!viewportLoading.value&&ready.value&&!busy.value&&exportView.value.phase!=='working'))
function focusFirstExportItem(){void nextTick(()=>{exportMenu.value?.querySelector<HTMLElement>('button:not([disabled])')?.focus()})}
function toggleExportMenu(keyboard:boolean){
  if(exportOpen.value){closeMenuRestore(exportOpen,exportTrigger.value,exportMenu.value);return}
  if(!exportAvailable.value)return
  groupMenuOpen.value=false
  exportOpen.value=true
  if(keyboard)focusFirstExportItem()
}
function closeMenuRestore(open:typeof exportOpen,trigger:HTMLElement|undefined,menu:HTMLElement|undefined){
  const inside=!!menu&&document.activeElement instanceof Node&&menu.contains(document.activeElement)
  open.value=false
  if(inside&&trigger?.isConnected)void nextTick(()=>trigger.focus())
}
function studioShortcuts(e:KeyboardEvent){
  if(e.key==='Escape'){
    if(exportOpen.value)closeMenuRestore(exportOpen,exportTrigger.value,exportMenu.value)
    if(groupMenuOpen.value)closeMenuRestore(groupMenuOpen,groupTrigger.value,groupMenuPanel.value)
  }
  if(e.isComposing||e.defaultPrevented)return
  // Ctrl+Alt+N/E and Ctrl+G/Ctrl+Shift+G are global page shortcuts: they never
  // fire while typing or while any modal surface is open. Keys pressed inside
  // the native editor iframe never reach this listener, so the iframe-internal
  // Ctrl+G/Ctrl+Shift+G editing shortcuts are unaffected.
  const typing=isEditableTarget(e.target)||isInsideDialog(e.target)
  if((e.ctrlKey||e.metaKey)&&!typing&&!(newOpen.value||layoutConfirmation.value||tourOpen.value||recoveriesOpen.value||mappingOpen.value)&&!hasOpenStudioDialog(document)){
    const key=e.key.toLowerCase()
    if(e.altKey&&key==='n'&&!props.readOnly){e.preventDefault();openNew(null);return}
    if(e.altKey&&key==='e'){e.preventDefault();toggleExportMenu(true);return}
    if(!e.altKey&&key==='g'&&!props.readOnly){e.preventDefault();void groupSelection(e.shiftKey);return}
  }
  if(newOpen.value||layoutConfirmation.value||tourOpen.value||!currentId.value||busy.value)return
  if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable],dialog,[role=dialog]'))return
  if(e.ctrlKey||e.metaKey){
    const key=e.key.toLowerCase()
    if(key==='s'&&!props.readOnly){e.preventDefault();void save(true)}
    if(key==='f'&&currentKind.value){e.preventDefault();outlineOpen.value=false;showOutline()}
  }
}
async function openProperties(tab:'node'|'structure'='node'){
  if(!client||!session||!host.value||busy.value)return
  assistantOpen.value=false;outlineOpen.value=false
  inspectorTab.value=tab;inspectorOpen.value=true
  const active=session
  try{
    if(!props.readOnly)await checkpoint()
    if(active!==session||!host.value)return
    const selection=await host.value.getSelection()
    if(active!==session)return
    if(selection.length)selectionChanged(selection)
    if(selection.some(s=>s.type==='edge'))inspectorTab.value='structure'
  }catch(error){fail(error)}
}
function goToSelection(id:string){propertyId.value=id;locateNode(id)}
const outlineCollapsedIds=ref<string[]>([])
function refreshOutlineCollapsed(xml:string,force=false){
  if((propertyContent.value?.kind??currentKind.value)!=='mindmap'){outlineCollapsedIds.value=[];return}
  if(force||xml.includes('collapsed=')||outlineCollapsedIds.value.length)outlineCollapsedIds.value=readMindmapCollapsedIds(xml)
}
async function outlineRename(id:string,label:string){
  if(props.readOnly||(propertyContent.value?.kind??currentKind.value)!=='mindmap')return
  await applyContent([{op:'update_node',id,changes:{label}}])
}
async function outlineReparent(id:string,parentId:string){
  if(props.readOnly||(propertyContent.value?.kind??currentKind.value)!=='mindmap')return
  if(await applyContent([{op:'update_node',id,changes:{parentId}}])===true)locateNode(id)
}
let foldingBranch=false
async function toggleOutlineBranch(id:string){
  if(props.readOnly||(propertyContent.value?.kind??currentKind.value)!=='mindmap'||busy.value||viewportLoading.value||!ready.value||foldingBranch||pendingContent||pendingRendering||pendingRestore)return
  foldingBranch=true
  try{
    const editor=topicAdapter()
    if(!editor)throw new Error('编辑器尚未就绪。')
    editor.toggleBranchCollapsed(id,{preserveFocus:true})
    outlineCollapsedIds.value=editor.collapsedTopicIds()
    // Folding is an explicit user document mutation. Saving uses the normal
    // session/capture path and therefore remains undoable and recoverable.
    void save()
  }catch(error){fail(error)}finally{foldingBranch=false}
}
async function addNote(){
  const id=crypto.randomUUID()
  if(await applyContent([{op:'add_node',node:{id,kind:'note',label:'说明文字'}}])){
    propertyId.value=id
    inspectorOpen.value=true;inspectorTab.value='node';assistantOpen.value=false;outlineOpen.value=false
    // The entry is available with or without an existing selection. Notes
    // intentionally stay independent business annotations (no fake flow edge
    // or parent ownership); opening native text editing makes creation immediate.
    try{const editor=topicAdapter();if(editor)editor.editNode(id);else locateNode(id)}catch{locateNode(id)}
  }
}
async function applyContent(operations:DiagramOperation[],assistant?:{revision:number;requestId:string}){
  if(pendingContent&&operations.length&&pendingContent.requestId!==assistant?.requestId){message.value='上一次修改尚未确认，请先重试。';return false}
  if(props.readOnly)return
  if(pendingRendering||pendingRestore){message.value='请先重试确认当前排版结果，再修改内容。';return}
  if(!client||!session||!host.value||busy.value)return
  const active=session,bridge=host.value
  // Capture the submitted operation and its exact form text before ANY await.
  // Later input must survive even when capture/flush or an exact retry is slow.
  const submitted=pendingContent?undefined:{operations:structuredClone(operations),fields:snapshotNativeContentFields(textDrafts,active.diagramId,operations)}
  busy.value=true;clearTimeout(timer)
  try{
    await saveTask
    if(!pendingContent){
      await capture(true);await active.flush()
      if(active!==session||active.snapshot().dirty||active.snapshot().status!=='ready')throw new Error('当前图形尚未保存。')
      if(assistant&&assistant.revision!==active.snapshot().baseRevision)throw new Error('原图已有变动，请返回重新预览。')
      pendingContent={id:active.diagramId,operations:submitted!.operations,fields:submitted!.fields,expectedRevision:active.snapshot().baseRevision,requestId:assistant?.requestId??crypto.randomUUID(),assistant:!!assistant,beforeXML:active.snapshot().latestXML}
    }
    const request=pendingContent
    if(request.id!==active.diagramId)throw new Error('请先处理上一图形的属性提交')
    const input={operations:request.operations,expectedRevision:request.expectedRevision,requestId:request.requestId}
    request.record??=await (request.assistant?client.patchAI(request.id,input):client.patchContent(request.id,input))
    if(active!==session||identitySuspended.value||viewDisposed)return false
    const doc=request.record.document,selection=propertyId.value
    let branchVisibilityChanged=false
    if(!('mode'in doc)){
      await bridge.mergeXML(doc.rendering.engine.xml)
      if(doc.content.kind==='mindmap')branchVisibilityChanged=reconcileActiveMindmapVisibility()
    }
    const afterXML=await bridge.captureXML()
    const committedXML='mode'in doc?afterXML:doc.rendering.engine.xml
    await active.adoptCommitted(request.record,request.expectedRevision,branchVisibilityChanged?committedXML:afterXML)
    refreshOutlineCollapsed(afterXML,true)
    if(branchVisibilityChanged){
      await active.edit(afterXML)
      timer=setTimeout(()=>void save(),700)
    }
    if(!('mode'in doc)&&request.record.revision!==request.expectedRevision){
      rememberChange({content:true,before:request.expectedRevision,after:request.record.revision,beforeXML:request.beforeXML,afterXML})
    }
    title.value=nativeRecordIdentity(request.record).title;propertyContent.value='mode'in doc?undefined:doc.content
    rememberRecord(request.record)
    if(selection&&propertyContent.value?.nodes.some(n=>n.id===selection))locateNode(selection)
    for(const field of request.fields)textDrafts.acknowledge(field.key,field.value)
    pendingContent=undefined;message.value='';void refreshList().catch(fail);return true
  }catch(error){fail(error);if(error instanceof NativeApiError&&!error.uncertain&&!pendingContent?.record)pendingContent=undefined}finally{busy.value=false}
}
async function updateProperty(field:string,value:unknown){const node=propertyNode.value;if(!node)return;const key=textKey(field,node.id),submitted=textDrafts.read(key,'');await applyContent([{op:'update_node',id:node.id,changes:{[field]:value}} as DiagramOperation]);if(JSON.stringify(propertyContent.value?.nodes.find(n=>n.id===node.id)?.[field as keyof typeof node])===JSON.stringify(value))textDrafts.acknowledge(key,submitted)}
const assistantOpen=ref(false),outlineOpen=ref(false)
function toggleAssistant(){
  if(busy.value||props.readOnly)return
  assistantOpen.value=!assistantOpen.value
  if(assistantOpen.value){inspectorOpen.value=false;outlineOpen.value=false}
}
async function checkpoint(){
  if(busy.value||pendingRendering||pendingContent||pendingRestore||identitySuspended.value||switching.value||props.readOnly)throw new Error('请先完成当前操作。')
  if(!session)return
  const active=session
  await saveTask;await capture(true);await active.flush()
  const state=active.snapshot()
  if(session!==active||state.dirty||state.status!=='ready')throw new Error('请先完成当前图形的保存。')
  return state.baseRevision
}
async function acceptAI(preview:AssistantPreview,requestId:string,revision?:number,group?:string){
  if(!client||props.readOnly||busy.value||switching.value||identitySuspended.value)throw new Error('当前工作区无法写入。')
  if(revision===undefined){
    if(session||preview.operations)throw new Error('当前图形已切换，请重新预览。')
    busy.value=true
    try{
      const record=await client.createAI({content:preview.content,requestId,...(group?{workspaceGroupId:group}:{taskName:preview.content.title.slice(0,60)})})
      await showCreated(record)
    }finally{busy.value=false;if(viewportLoading.value)rollbackTarget()}
    return
  }
  if(preview.content.id!==session?.diagramId||!preview.operations?.length)throw new Error('修改目标不一致，请重新预览。')
  if(pendingContent&&pendingContent.requestId!==requestId)throw new Error('请先确认待处理修改。')
  if(!await applyContent(preview.operations,{requestId,revision}))throw new Error(message.value||'修改尚未确认，请重试。')
}
async function syncAgent(){
  if(busy.value)return
  try{
    await refreshList()
    const active=session
    if(!active||!client)return
    await checkpoint()
    const latest=await client.get(active.diagramId)
    if(active!==session||active.snapshot().baseRevision>=latest.revision)return
    if(props.collaborationUserId){remotePending=latest;await applyPendingRemote()}
    else await reloadRemote()
  }catch(error){fail(error)}
}
const selectedIds=ref<string[]>([]),selectedObjectIds=ref<string[]>([])
const batchStyle=reactive({fill:false,fillColor:'#eef0ff',stroke:false,strokeColor:'#596fea',font:false,fontColor:'#3c4cad',size:false,fontSize:16})
const batchStyleIds=computed(()=>[...new Set(selectedObjectIds.value)])
const batchStyleMessage=ref('')
function selectionChanged(selection:Array<{businessId?:string;type?:string}>){
  selectedIds.value=selection.flatMap(s=>s.businessId?[s.businessId]:[])
  selectedObjectIds.value=selection.flatMap(s=>s.businessId&&['node','annotation'].includes(s.type??'node')?[s.businessId]:[])
  propertyId.value=selection.length===1?selection[0].businessId??'':''
  batchStyleMessage.value=''
}
function topicAdapter(){return activeTopicEditor(document)}
function reconcileActiveMindmapVisibility(){
  if((propertyContent.value?.kind??currentKind.value)!=='mindmap')return false
  try{return topicAdapter()?.reconcileMindmapBranchVisibility()??false}catch{return false}
}
async function applyBatchStyle(){
  if(props.readOnly||busy.value||viewportLoading.value||!ready.value||batchStyleIds.value.length<2||pendingContent||pendingRendering||pendingRestore)return
  const style:{fillColor?:string;strokeColor?:string;fontColor?:string;fontSize?:number}={}
  if(batchStyle.fill)style.fillColor=batchStyle.fillColor
  if(batchStyle.stroke)style.strokeColor=batchStyle.strokeColor
  if(batchStyle.font)style.fontColor=batchStyle.fontColor
  if(batchStyle.size)style.fontSize=batchStyle.fontSize
  if(!Object.keys(style).length){batchStyleMessage.value='请先勾选要批量调整的颜色或字号。';return}
  try{
    const editor=topicAdapter()
    if(!editor)throw new Error('编辑器尚未就绪。')
    const changed=editor.applyStyleToSelection(style)
    batchStyleMessage.value=`已批量更新 ${changed.length} 个节点的样式；可用原生撤销恢复。`
  }catch(error){fail(error)}
}
function locateNode(id:string){
  if(!id||!ready.value)return
  try{host.value?.selectNode(id)}catch(error){fail(error)}
}
async function addNode(mode:'child'|'sibling'='child'){
  if(props.readOnly||!ready.value||!host.value||busy.value||pendingContent)return
  if(currentKind.value==='mindmap'||currentKind.value==='flowchart'){
    try{await host.value.insertTopic(currentKind.value==='mindmap'?mode:'next')}catch(error){fail(error)}
    return
  }
  const c=propertyContent.value,anchor=propertyNode.value
  if(!c)return
  const id=crypto.randomUUID()
  const node={id,kind:['architecture','technical'].includes(c.kind)?'module':c.kind==='dataflow'?'card':'task',label:'新节点',
    ...(c.kind==='swimlane'?{laneId:anchor?.laneId??c.lanes[0]?.id,phaseId:anchor?.phaseId??c.phases[0]?.id}:{}),
    ...(['architecture','technical'].includes(c.kind)?{groupId:anchor?.groupId??c.groups[0]?.id}:{})}
  await applyContent([{op:'add_node',node} as DiagramOperation])
  if(propertyContent.value?.nodes.some(n=>n.id===id))locateNode(id)
}
async function renameFile(id:string,name:string){if(id===currentId.value){const key=textKey('title');await applyContent([{op:'set_title',title:name}]);if(title.value===name)textDrafts.acknowledge(key,name);return}if(!client)return;try{const record=await client.get(id);await client.patchContent(id,{operations:[{op:'set_title',title:name}],expectedRevision:record.revision,requestId:crypto.randomUUID()});await refreshList()}catch(error){fail(error)}}
async function duplicateFile(id:string){if(!client)return;try{if(id===currentId.value){await capture(true);await session?.flush()}const record=await client.get(id),bytes=new TextEncoder().encode(JSON.stringify(record.document));let raw='';for(const byte of bytes)raw+=String.fromCharCode(byte);const copy=await client.importBusiness({format:'project',data:btoa(raw),requestId:crypto.randomUUID(),workspaceGroupId:items.value.find(i=>i.id===id)?.workspaceGroupId??null});await refreshList();await open(items.value.find(i=>i.id===nativeRecordIdentity(copy).id)!)}catch(error){fail(error)}}
const sidebar:SidebarAdapter=reactive({get documents(){return items.value.map(item=>({...item,...(item.format===2?{statusLabel:'只读 · 未迁移'}:{})}))},get activeId(){return displayId.value??''},get assignments(){return Object.fromEntries(items.value.filter(i=>i.workspaceGroupId).map(i=>[i.id,i.workspaceGroupId!]))},get workspaceGroups(){return sidebarGroups.value},get trash(){return sidebarTrash.value},get recoveries(){return drafts.value},get shared(){return enabled.value},get pending(){return busy.value},get storageError(){return message.value},open:(id:string)=>{const item=items.value.find(i=>i.id===id);if(item)void open(item)},renameDocument:renameFile,duplicateDocument:duplicateFile,
 deleteDocument:async(id:string)=>{try{const item=items.value.find(i=>i.id===id);if(!item||!client)return;const active=id===currentId.value;if(active&&!await leaveCurrent())return;const revision=(await client.get(id)).revision;if(await organize('/diagrams/'+encodeURIComponent(id)+'?revision='+revision,'DELETE')&&(active||route.query.diagram===id))updateDiagramQuery()}catch(error){fail(error)}},
 createWorkspaceGroup:(name:string,parentId?:string|null)=>organize('/groups','POST',{name,...(parentId?{parentId}:{})}),renameWorkspaceGroup:(id:string,name:string)=>organize('/groups/'+encodeURIComponent(id),'PUT',{name,expectedRevision:sidebarGroups.value.find(g=>g.id===id)?.revision}),moveWorkspaceGroup:(id:string,parentId:string|null)=>{const g=sidebarGroups.value.find(g=>g.id===id);return organize('/groups/'+encodeURIComponent(id),'PUT',{name:g?.name,expectedRevision:g?.revision,parentId})},deleteWorkspaceGroup:(id:string)=>organize('/groups/'+encodeURIComponent(id)+'?revision='+sidebarGroups.value.find(g=>g.id===id)?.revision,'DELETE'),moveToWorkspaceGroup:(id:string,workspaceGroupId:string|null)=>organize('/diagrams/'+encodeURIComponent(id)+'/group','PUT',{workspaceGroupId,expectedWorkspaceGroupId:items.value.find(i=>i.id===id)?.workspaceGroupId??null}),restoreDeleted:(item:SidebarTrash)=>organize('/trash/'+encodeURIComponent(item.id)+'/restore','POST',{expectedRevision:item.revision,deletedAt:item.deletedAt}),purgeDeleted:(item:SidebarTrash)=>organize('/trash/'+encodeURIComponent(item.id)+'?revision='+item.revision+'&deletedAt='+item.deletedAt,'DELETE'),notify:()=>{}})
async function savedExportRevision(active:NativeSaveSession,key:string){
  await capture(true);await active.flush()
  const saved=active.snapshot()
  if(active!==session||key!==sessionKey.value||saved.dirty||!saved.backedUp||saved.status!=='ready')throw new NativeApiError('当前编辑尚未保存成功，请先保留恢复数据',409,'EXPORT_SAVE_REQUIRED')
  return saved.baseRevision
}
/** 仅在导出管线成功后由控制器调用；API 缺失或权限拒绝一律抛错，控制器回退为原下载。节点复制等原生剪贴板编辑不经过此路径。 */
async function writePngToClipboard(blob:Blob){
  if(typeof navigator==='undefined'||!navigator.clipboard||typeof navigator.clipboard.write!=='function'||typeof ClipboardItem==='undefined')throw new Error('此浏览器不支持复制图片到剪贴板')
  await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])
}
async function exportFile(format:ExportFormat,copy=false){
  exportOpen.value=false
  if(!client||!session||busy.value||exportView.value.phase==='working')return
  const active=session,key=sessionKey.value,activeClient=client
  let revision:number
  busy.value=true
  try{revision=await savedExportRevision(active,key)}catch(error){if(active===session)fail(error);return}finally{busy.value=false}
  if(!exportController)exportController=new NativeExportController(activeClient,view=>{exportView.value=view},(blob,filename)=>{const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)},undefined,writePngToClipboard)
  const imageOptions=['png','svg'].includes(format)?{background:exportTransparent.value?'transparent' as const:'white' as const,scale:exportScale.value}:undefined
  await exportController.start({dataRootId:active.dataRootId,diagramId:active.diagramId,revision,format,...(copy?{delivery:'copy' as const}:{}),...(imageOptions?{options:imageOptions}:{})})
}

function options(diagramId:string,openSignal?:AbortSignal):NativeSessionOptions{
  const collaboration=()=>({baseURL:props.apiBase+'/studio-api/native',diagramId,dataRootId:rootId.value,userId:props.collaborationUserId!,fetch:props.clientOptions?.fetch})
  const transport:NativeTransport={
    health:()=>client!.health(openSignal),
    get:id=>client!.get(id,openSignal),
    saveEditor:props.collaborationUserId?async(_id,input)=>(await commitCloudCollaboration(collaboration(),input)).record:(id,input)=>client!.saveEditor(id,input)
  }
  return {dataRootId:rootId.value,diagramId,transport,drafts:repository,
    ...(props.collaborationUserId?{reconcileRecord:async(baseXML:string,record:NativeDrawingRecord)=>{
      const active=session,bridge=host.value,key=sessionKey.value
      if(!active||active.diagramId!==diagramId||!bridge||!ready.value||identitySuspended.value)throw new NativeApiError('协同画布会话已改变，草稿保留',409,'COLLABORATION_SESSION_CHANGED')
      const waitingSince=Date.now()
      while(bridge.isInteracting()){
        if(active!==session||key!==sessionKey.value||identitySuspended.value)throw new NativeApiError('协同会话已改变，草稿保留',409,'COLLABORATION_SESSION_CHANGED')
        if(Date.now()-waitingSince>30000)throw new NativeApiError('请先结束当前编辑，再重试同步；草稿已保留',503,'COLLABORATION_EDIT_IN_PROGRESS')
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      collaborationApplying.value=true;clearTimeout(timer)
      try{
        await nextTick()
        const visible=await bridge.commitAndCaptureXML()
        await active.edit(visible)
        const merged=mergeNativeSnapshots(baseXML,visible,record.document.rendering.engine.xml)
        if(active!==session||key!==sessionKey.value||identitySuspended.value)throw new NativeApiError('协同会话已改变，未应用远端内容',409,'COLLABORATION_SESSION_CHANGED')
        if(!sameNativeState(visible,merged))await bridge.applyRemoteXML(visible,merged)
        return await bridge.captureXML()
      }finally{collaborationApplying.value=false}
    }}:{}),
    onChange:s=>{if(session?.sessionId===s.sessionId){snapshot.value=s;refreshOutlineCollapsed(s.latestXML);clearTimeout(draftTimer);draftTimer=setTimeout(()=>void refreshDrafts(),150)}},
    onAcknowledged:ack=>{if(session?.diagramId===nativeRecordIdentity(ack.record).id){title.value=nativeRecordIdentity(ack.record).title;propertyContent.value='mode'in ack.record.document?undefined:ack.record.document.content;message.value='';void refreshList().catch(fail);void applyPendingRemote()}}}
}
function stopCollaboration(){collaborationAbort?.abort();collaborationAbort=undefined;remotePending=undefined;clearTimeout(remoteTimer);lastCloudRecovery=0;collaborationState.value=''}
async function recoverCloudConnection(active:NativeSaveSession){if(active!==session||identitySuspended.value||props.readOnly||navigator.onLine===false||active.snapshot().status!=='offline'||Date.now()-lastCloudRecovery<2000)return;lastCloudRecovery=Date.now();try{await active.retry()}catch(error){if(active===session)fail(error)}}
async function applyPendingRemote(){
  const active=session,record=remotePending
  if(!active||!record||identitySuspended.value)return
  if(!ready.value||busy.value||collaborationApplying.value||host.value?.isInteracting()){clearTimeout(remoteTimer);remoteTimer=setTimeout(()=>void applyPendingRemote(),200);return}
  const state=active.snapshot()
  if(record.revision<state.baseRevision||record.revision===state.baseRevision&&['ready','dirty'].includes(state.status)){remotePending=undefined;return}
  try{
    if(await active.receiveRemote(record)){drawingUndo=[];drawingRedo=[];if(remotePending===record)remotePending=undefined;title.value=nativeRecordIdentity(record).title;propertyContent.value=!('mode'in record.document)?record.document.content:undefined;void refreshList().catch(fail);if(active.snapshot().dirty&&!props.readOnly)timer=setTimeout(()=>void save(),700)}
    else {clearTimeout(remoteTimer);remoteTimer=setTimeout(()=>void applyPendingRemote(),200)}
  }catch(error){collaborationState.value='协同冲突，草稿已保留';if(active===session)fail(error)}
}
function startCollaboration(){
  if(!props.collaborationUserId||!session||!ready.value||identitySuspended.value)return
  stopCollaboration();const active=session,controller=new AbortController();collaborationAbort=controller
  void (async()=>{let retries=0;while(!controller.signal.aborted&&active===session){
    collaborationState.value=retries?'协同重连中':'连接协同'
    try{await subscribeCloudCollaboration({baseURL:props.apiBase+'/studio-api/native',diagramId:active.diagramId,dataRootId:active.dataRootId,userId:props.collaborationUserId!,fetch:props.clientOptions?.fetch,since:active.snapshot().baseRevision,signal:controller.signal,
      onEvent:async event=>{if(controller.signal.aborted||active!==session)return;retries=0;collaborationState.value='协同已连接';await recoverCloudConnection(active);if(event.revision>=active.snapshot().baseRevision){if(!remotePending||event.revision>=remotePending.revision)remotePending=event.record;await applyPendingRemote()}},
      onHeartbeat:()=>{if(!controller.signal.aborted){collaborationState.value='协同已连接';void recoverCloudConnection(active).then(()=>applyPendingRemote())}}
    })}catch(error){if(controller.signal.aborted)return;collaborationState.value='协同连接中断，草稿已保留';if(error instanceof NativeApiError&&[401,403].includes(error.status)){try{await client?.health()}catch(cause){fail(cause)};return}if(error instanceof NativeApiError&&[404,410].includes(error.status)){collaborationState.value='图形已删除，草稿已保留';clearTimeout(remoteTimer);remotePending=undefined;fail(error);return}}
    if(controller.signal.aborted)return
    await new Promise<void>(resolve=>{const done=()=>{clearTimeout(wait);controller.signal.removeEventListener('abort',done);resolve()},wait=setTimeout(done,Math.min(8000,500*2**Math.min(retries++,4)));controller.signal.addEventListener('abort',done,{once:true})})
  }})().catch(fail)
}
function activate(next:NativeSaveSession,name:string){stopCollaboration();drawingUndo=[];drawingRedo=[];pendingRestore=undefined;editorSafetyPaused.value=false;propertyContent.value=next.initialContent;orientation.value=next.initialOrientation??'vertical';propertyId.value='';selectedIds.value=[];selectedObjectIds.value=[];session=next;snapshot.value=next.snapshot();sessionKey.value=next.dataRootId+':'+next.sessionId;initialXML.value=snapshot.value.latestXML;refreshOutlineCollapsed(initialXML.value,true);title.value=name;ready.value=false;captureFailed.value=false;message.value='';exportController?.reset();updateDiagramQuery(next.diagramId)}
async function capture(commit=false,allowUnbackedDownload=false){
  if(props.readOnly)return
  const active=session,key=sessionKey.value
  if(active&&(!host.value||!ready.value))throw new NativeApiError('编辑器尚未就绪，尚不能确认当前原生模型',0,'EDITOR_NOT_READY')
  if(active&&host.value&&ready.value){
    let xml:string
    try{reconcileActiveMindmapVisibility();xml=await (commit?host.value.commitAndCaptureXML():host.value.captureXML())}catch(error){if(active===session)captureFailed.value=true;throw error}
    if(active===session&&key===sessionKey.value){
      captureFailed.value=false
      refreshOutlineCollapsed(xml)
      try{await active.edit(xml)}catch(error){if(!allowUnbackedDownload||!(error instanceof NativeDraftError)||active.snapshot().latestXML!==xml)throw error;fail(error)}
    }
  }
}
function save(retry=false):Promise<void>{
  if(busy.value||pendingRendering||pendingRestore)return Promise.resolve()
  if(saveTask)return saveTask
  const active=session;if(!active||identitySuspended.value||collaborationApplying.value)return Promise.resolve()
  clearTimeout(timer)
  if(!retry&&host.value?.isInteracting()){timer=setTimeout(()=>void save(),300);return Promise.resolve()}
  const task=(async()=>{try{await capture(retry);if(active!==session||identitySuspended.value||busy.value)return;if(retry)await active.retry();else await active.flush();if(active.snapshot().status==='ready')message.value='';await applyPendingRemote()}catch(error){if(active===session)fail(error)}})()
  const tracked=task.finally(()=>{if(saveTask===tracked)saveTask=undefined});saveTask=tracked;return tracked
}
async function validateLeave(preserveOnly=false){
  if(props.readOnly)return true
  if(pendingRendering){message.value='排版结果正在确认，请先重试排版。';return false}
  if(pendingRestore){message.value='撤销或重做还在确认，请重试该操作。';return false}
  if(pendingContent){message.value='属性修改结果尚待确认，请先重试保存修改。';return false}
  if(deletingBranch.value){message.value='正在处理原生分支删除，请完成后再切换图形。';return false}
  if(!session)return true
  const active=session;clearTimeout(timer)
  try{await capture(true)}catch(error){fail(error);return false}
  try{if(!preserveOnly&&!active.snapshot().inflight)await active.flush()}catch(error){fail(error)}
  try{await active.waitForBackup()}catch(error){fail(error)}
  if(active!==session)return false
  const s=active.snapshot()
  if(!s.backedUp){message.value='本机草稿未备份，请先下载恢复数据；当前编辑器已保留。';return false}
  if((s.dirty||s.status==='conflict'||s.status==='deleted')&&!window.confirm('最新编辑已保留为本机草稿，保存尚未完成。保留草稿并离开当前图形？'))return false
  return true
}
async function leaveCurrent(preserveOnly=false){
  if(switching.value)return false
  if(!await validateLeave(preserveOnly))return false
  const active=session
  try{await active?.close()}catch(error){fail(error);return false}
  if(session===active){stopCollaboration();session=undefined;snapshot.value=undefined;sessionKey.value='';ready.value=false}
  await refreshDrafts();return true
}
function rollbackTarget(){displayTarget.value=undefined;viewportLoading.value=false;switching.value=false;updateDiagramQuery(currentId.value)}
function showTarget(item:NativeMetadata){exportController?.reset();displayTarget.value=item;viewportLoading.value=true;switching.value=true;message.value='';updateDiagramQuery(item.id)}
function hostReady(event:{sessionKey:string}){
  if(event.sessionKey!==sessionKey.value)return
  ready.value=true
  reconcileActiveMindmapVisibility()
  startCollaboration()
  if(activeReadyWaiter?.key===event.sessionKey){const waiter=activeReadyWaiter;activeReadyWaiter=undefined;waiter.resolve()}
  if(!pendingOpen&&(!displayTarget.value||displayTarget.value.id===currentId.value)){displayTarget.value=undefined;viewportLoading.value=false;switching.value=false}
}
function hostError(event:{sessionKey:string;message:string}){if(event.sessionKey!==sessionKey.value)return;message.value=event.message;if(activeReadyWaiter?.key===event.sessionKey){const waiter=activeReadyWaiter;activeReadyWaiter=undefined;waiter.reject(new Error(event.message))}}
async function activatePrepared(next:NativeSaveSession,name:string,expectedGeneration?:number){
  const generation=expectedGeneration??invalidateTransitions(),previous=session,viewport=host.value
  viewportLoading.value=true;switching.value=true
  const valid=()=>!viewDisposed&&generation===transitionGeneration&&session===previous
  let committed=false
  try{
    if(!viewport)throw new Error('画布宿主尚未就绪，未切换图形')
    await viewport.prepare({sessionKey:next.dataRootId+':'+next.sessionId,initialXML:next.snapshot().latestXML,title:name})
    if(!valid())throw new Error('切图请求已失效')
    const displayed=new Promise<void>((resolve,reject)=>{activeReadyWaiter={key:next.dataRootId+':'+next.sessionId,resolve,reject}})
    // No await between the final token check and commit: a newer click cannot
    // strand a closed old session or activate an obsolete candidate.
    activate(next,name);committed=true
    if(displayTarget.value&&displayTarget.value.id!==next.diagramId)updateDiagramQuery(displayTarget.value.id)
    void previous?.close().catch(error=>{if(!viewDisposed&&session===next)message.value='原图已保存或保留草稿，但本机关闭清理未完成：'+(error instanceof Error?error.message:String(error))})
    await displayed
  }catch(error){if(!committed){viewport?.discardPrepared();await next.close().catch(()=>{})}throw error}
}
async function paintViewport(){
  await nextTick()
  if(viewDisposed)return
  await new Promise<void>(resolve=>{
    let frame:number
    const done=()=>{cancelTargetPaint=undefined;resolve()}
    cancelTargetPaint=()=>{cancelAnimationFrame(frame);done()}
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(done)})
  })
}
async function processOpen(){
  let validated=false
  busy.value=true
  try{
    while(pendingOpen&&!viewDisposed){
      const target=pendingOpen,generation=transitionGeneration;pendingOpen=undefined
      try{
        await paintViewport()
        if(viewDisposed||generation!==transitionGeneration)continue
        if(!validated){if(!await validateLeave())throw new Error(message.value||'已保留当前图形');validated=true}
        if(generation!==transitionGeneration)continue
        const controller=new AbortController()
        activeOpenAbort=controller;activeOpenDiagramId=target.id
        let next:NativeSaveSession,opened=false
        try{next=await NativeSaveSession.open(options(target.id,controller.signal));opened=true}
        finally{if(activeOpenAbort===controller)activeOpenAbort=undefined;if(!opened&&activeOpenDiagramId===target.id)activeOpenDiagramId=undefined}
        if(generation!==transitionGeneration||viewDisposed){if(activeOpenDiagramId===target.id)activeOpenDiagramId=undefined;await next.close().catch(()=>{});continue}
        try{await activatePrepared(next,target.title,generation)}
        finally{if(activeOpenDiagramId===target.id)activeOpenDiagramId=undefined}
        validated=false
      }catch(error){
        if(generation!==transitionGeneration)continue
        rollbackTarget();fail(error);return
      }
    }
  }finally{busy.value=false;if(!viewDisposed&&!viewportLoading.value)switching.value=false}
}
async function open(item:NativeMetadata){
  if(window.innerWidth<680)sidebarHidden.value=true
  if(item.format!==3){message.value='此图尚未迁移，当前为只读记录；未打开原生编辑器，也未修改原文件。';return}
  if(busy.value&&!openWorker)return
  if(!switching.value&&item.id===currentId.value)return
  if(switching.value&&item.id===currentId.value){
    // Cancelling back to the still-open document is not a new open. The old
    // NativeSaveSession has not been closed yet, so keep it, invalidate the
    // outbound candidate and avoid a redundant network fetch/session rebuild.
    pendingOpen=undefined
    invalidateTransitions()
    host.value?.discardPrepared()
    rollbackTarget()
    return
  }
  if(openWorker&&(pendingOpen?.id===item.id||activeOpenDiagramId===item.id))return openWorker
  showTarget(item);pendingOpen=item;invalidateTransitions();if(!activeReadyWaiter)host.value?.discardPrepared()
  if(openWorker)return openWorker
  openWorker=processOpen().finally(()=>{openWorker=undefined})
  return openWorker
}
function xml(event:{sessionKey:string;xml:string;reason:'save'|'autosave'}){
  if(props.readOnly||identitySuspended.value||collaborationApplying.value||event.sessionKey!==sessionKey.value||!session||busy.value||pendingRendering||pendingRestore)return
  const active=session;clearTimeout(timer)
  const consume=()=>{if(active!==session)return;if(event.reason==='save')void save();else timer=setTimeout(()=>void save(),700)}
  const captureError=(error:unknown)=>{if(active===session)fail(error)}
  // Native undo/redo can restore a cell into a folded branch with its old
  // visible cache. Reconcile before accepting the autosaved XML so the cache
  // never becomes authority over the collapsed topic attribute.
  if(reconcileActiveMindmapVisibility()){
    void capture().then(consume).catch(captureError)
    return
  }
  refreshOutlineCollapsed(event.xml)
  void active.edit(event.xml).then(consume).catch(captureError)
}
function requested(event:{sessionKey:string;reason:'save'|'autosave'}){if(!props.readOnly&&!identitySuspended.value&&!collaborationApplying.value&&!busy.value&&event.sessionKey===sessionKey.value&&event.reason==='save')void save()}
function download(value:NativeRecoveryDownload){const url=URL.createObjectURL(new Blob([value.contents],{type:value.mimeType})),anchor=document.createElement('a');anchor.href=url;anchor.download=value.filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function downloadCurrent(){if(busy.value)return;busy.value=true;try{await capture(true,true);if(session)download(session.downloadRecovery())}catch(error){fail(error)}finally{busy.value=false}}
async function restore(draft:NativeDraft){
  if(!client||busy.value)return
  busy.value=true
  try{
    if(!await leaveCurrent())return
    const result=await NativeSaveSession.recover(options(draft.diagramId),draft)
    if('session' in result){
      activate(result.session,items.value.find(i=>i.id===draft.diagramId)?.title||'恢复草稿')
      if(result.kind==='pending-retry')message.value='已恢复未确认请求，请点击“重试保存”精确确认；源草稿仍保留。'
    }else message.value=result.error.message+'。请下载恢复数据；不会覆盖或复活原图。'
    await refreshDrafts()
  }catch(error){fail(error)}finally{busy.value=false}
}
async function remove(draft:NativeDraft){
  if(draft.sessionId===session?.sessionId){message.value='请先离开当前编辑会话，再移除此草稿。';return}
  if(!window.confirm('仅移除此份本机草稿？正式图形不受影响。'))return
  try{if(!await repository.remove(draft,draft))message.value='草稿已有更新，未移除。';await refreshDrafts()}catch(error){fail(error)}
}
async function reloadRemote(){
  if(!client||!session||busy.value)return
  const id=session.diagramId;busy.value=true
  try{switching.value=true;viewportLoading.value=true;if(!await validateLeave(true))return;const next=await NativeSaveSession.open(options(id));await refreshList();await activatePrepared(next,items.value.find(item=>item.id===id)?.title||title.value)}catch(error){fail(error)}finally{if(viewportLoading.value)rollbackTarget();switching.value=false;busy.value=false}
}
async function refresh(){try{await refreshList();await refreshDrafts();if(session&&client){const remote=await client.get(session.diagramId);if(remote.revision!==session.snapshot().baseRevision)message.value='远端已有新修订。当前编辑保留不变，可明确重新读取远端。'}}catch(error){fail(error)}}
async function retryExport(){
  const controller=exportController,target=controller?.retryTarget
  if(!client||!session||busy.value||exportView.value.phase!=='failed'||!controller||!target)return
  const active=session,key=sessionKey.value
  if(active.dataRootId!==target.dataRootId||active.diagramId!==target.diagramId)return
  let revision:number
  busy.value=true
  try{
    revision=await savedExportRevision(active,key)
    if(active!==session||key!==sessionKey.value||target!==controller.retryTarget||active.dataRootId!==target.dataRootId||active.diagramId!==target.diagramId)return
  }catch(error){if(active===session)fail(error);return}finally{busy.value=false}
  if(revision===target.revision)await controller.retry()
  else await controller.start({...target,revision})
}

const beforeUnload=(event:BeforeUnloadEvent)=>{if(pendingRendering||pendingRestore||pendingContent||importPending.value||mappingOpen.value||snapshot.value&&(snapshot.value.dirty||!snapshot.value.backedUp||captureFailed.value||host.value?.hasUncommittedText())){event.preventDefault();event.returnValue=''}}
onMounted(()=>{
  window.addEventListener('beforeunload',beforeUnload)
  window.addEventListener('pointerdown',dismissMenus,true)
  window.addEventListener('keydown',studioShortcuts)
  void bootstrap()
})
onBeforeUnmount(()=>{
  window.removeEventListener('pointerdown',dismissMenus,true)
  window.removeEventListener('keydown',studioShortcuts)
})
async function bootstrap(){
  viewportLoading.value=true;startupFailed.value=false;message.value=''
  try{const health=await new NativeClient(props.apiBase,props.clientOptions).health();rootId.value=health.dataRootId;enabled.value=health.capabilities.nativePilot&&health.capabilities.nativeDocumentWrites;layoutEnabled.value=health.capabilities.configureRendering===true;supportedKinds.value=(health.capabilities.supportedKinds??[]) as DiagramKind[];if(supportedKinds.value.length&&!supportedKinds.value.includes(createKind.value))createKind.value=supportedKinds.value[0];if(enabled.value){client=new NativeClient(props.apiBase,{...props.clientOptions,expectedDataRootId:health.dataRootId});await refreshList();const requested=route.query.diagram;if(typeof requested==='string'){const item=items.value.find(item=>item.id===requested);if(item?.format===3)await open(item);else message.value=item?'此图尚未迁移，只读保留；不会打开原生编辑或自动迁移。':'图形不存在或已删除；未创建任何新图。'}}if(!enabled.value)throw new Error('此工作区尚未启用原生编辑，请检查服务配置。');await refreshDrafts()}catch(error){startupFailed.value=true;fail(error)}finally{if(!openWorker&&!activeReadyWaiter)viewportLoading.value=false}
  if(props.onboardingKey&&enabled.value&&!onboarding.value.seen)startTour()
}
function suspendForIdentityChange():Promise<void>{
  if(suspension)return suspension
  identitySuspended.value=true;stopCollaboration();clearTimeout(timer);clearTimeout(draftTimer);exportController?.reset()
  invalidateTransitions();pendingOpen=undefined;cancelTargetPaint?.();host.value?.discardPrepared()
  const active=session,bridge=host.value
  suspension=(async()=>{
    try{if(active&&bridge&&ready.value&&!props.readOnly){const xml=await bridge.commitAndCaptureXML();await active.edit(xml)}}
    finally{await active?.close();if(session===active){session=undefined;ready.value=false}}
  })()
  return suspension
}
defineExpose({prepareLeave:async()=>{if(busy.value||switching.value||identitySuspended.value)return false;return validateLeave()},suspendForIdentityChange,onboardingTeamSucceeded,startTour})
onBeforeRouteLeave(async()=>leaveCurrent())
onBeforeUnmount(()=>{stopCollaboration();viewDisposed=true;invalidateTransitions();cancelTargetPaint?.();pendingOpen=undefined;activeReadyWaiter?.reject(new Error('画布已关闭'));activeReadyWaiter=undefined;host.value?.discardPrepared();clearTimeout(timer);clearTimeout(draftTimer);exportController?.reset();window.removeEventListener('beforeunload',beforeUnload);void session?.close().catch(()=>{})})
</script>

<template>
  <div class="studio-root native-appearance" :inert="props.interactionLocked||identitySuspended||collaborationApplying" :aria-busy="props.interactionLocked||identitySuspended||undefined" :data-appearance="appearance" @click="exportOpen=false;groupMenuOpen=false">
    <WorkspaceSidebar v-show="!sidebarHidden" :available="enabled&&!startupFailed" @home="goHome" :read-only="props.readOnly" :adapter="sidebar" :show-group-creation="true" @new="openNew" @import="openImport" @file-drop="dropImport" @activity="activityDialog?.show($event)" @recoveries="recoveriesOpen=true" :backup-enabled="false" @help="documentationOpen=true">
      <template #workspace><slot name="workspace"/></template>
      <template #sidebar-footer><slot name="sidebar-footer"/></template>
    </WorkspaceSidebar>
    <main class="studio-main">
    <header class="studio-header">
      <button class="studio-icon sidebar-toggle" :aria-label="sidebarHidden?'展开侧栏':'收起侧栏'" @click="sidebarHidden=!sidebarHidden"><Icon name="panel"/></button>
      <button v-if="displayId" class="studio-text-btn" :disabled="busy||viewportLoading" @click="goHome"><Icon name="files" :size="16"/>首页</button>
      <div class="studio-document-name"><template v-if="sessionKey||displayTarget"><span class="studio-kind"><Icon :name="displayKind||'code'" :size="15"/>{{displayKind?kindLabels[displayKind]:displayMode==='canvas-only'?'画布':'图形'}}</span><input :value="textDrafts.read(textKey('title',undefined,displayId),displayTitle)" @input="textDrafts.write(textKey('title'),($event.target as HTMLInputElement).value)" :disabled="props.readOnly||!sessionKey||busy||viewportLoading" @change="renameFile(currentId!,($event.target as HTMLInputElement).value)" aria-label="图形标题"/><span class="studio-save-state" :class="{error:snapshot&&!['ready','dirty','saving'].includes(snapshot.status)}" role="status" :data-status="snapshot?.status"><Icon :name="snapshot?.status==='ready'?'check':'edit'" :size="13"/>{{status}}</span><span v-if="collaborationState" class="studio-save-state studio-collaboration-state" role="status" :title="collaborationState">{{collaborationState}}</span></template><span v-else class="studio-empty-title">工作台</span></div>
      <div class="studio-header-actions"><slot name="account"/><button v-if="displayKind&&!props.readOnly" class="studio-text-btn assistant-toggle" :aria-pressed="assistantOpen" :disabled="busy||viewportLoading||!ready" @click="toggleAssistant"><Icon name="sparkles" :size="16"/>AI 绘图</button><button class="studio-icon" aria-label="文档" title="文档" @click="documentationOpen=true"><Icon name="book"/></button><div class="studio-appearance-switch" role="group" aria-label="界面主题"><button :aria-pressed="appearance==='light'" aria-label="浅色主题" title="浅色主题" @click="setAppearance('light')"><Icon name="sun" :size="15"/></button><button :aria-pressed="appearance==='dark'" aria-label="深色主题" title="深色主题" @click="setAppearance('dark')"><Icon name="moon" :size="15"/></button></div><button v-if="displayKind" class="studio-icon" :aria-pressed="inspectorOpen" aria-label="属性面板" title="属性面板" :disabled="busy||viewportLoading||!ready" @click="openProperties()"><Icon name="panel"/></button><div v-if="displayId" class="studio-export-wrap" @click.stop><button ref="exportTrigger" class="studio-primary" :disabled="!sessionKey||viewportLoading||!ready||busy||exportView.phase==='working'" title="导出（Ctrl+Alt+E）" @click="toggleExportMenu(isKeyboardClick($event))"><Icon name="export" :size="15"/>导出<Icon name="chevron" :size="12"/></button><div v-if="exportOpen" ref="exportMenu" class="studio-menu"><button @click="exportFile('svg')">SVG 矢量图</button><button @click="exportFile('png')">PNG 图片</button><button :disabled="!exportAvailable" title="复制 PNG 到剪贴板；剪贴板不可用时自动改为下载" @click="exportFile('png',true)">复制 PNG</button><button v-if="displayMode!=='canvas-only'" @click="exportFile('json')">JSON 内容数据</button><button v-if="displayKind==='mindmap'&&displayMode!=='canvas-only'" title="仅含主题及层级，不含说明及样式" @click="exportFile('markdown')">Markdown 大纲</button><button @click="exportFile('project.json')">工作区文件</button><button @click="exportFile('drawio')">draw.io 文件</button><div class="studio-export-options" aria-label="图片导出选项"><strong>图片选项</strong><label><input v-model="exportTransparent" type="checkbox"/>透明背景</label><label>清晰度<select v-model.number="exportScale" aria-label="图片导出清晰度"><option :value="1">1×</option><option :value="2">2×</option><option :value="3">3×</option></select></label><span>仅用于 PNG/SVG</span></div></div></div></div>
    </header>
    <div v-if="exportView.phase!=='idle'" class="studio-storage-error" role="status">r{{exportView.revision}} · {{exportView.message}} <button v-if="exportView.phase==='failed'" :disabled="busy" @click="retryExport">重试导出</button><button v-else-if="exportView.phase==='working'" @click="exportController?.reset()">停止等待</button><button v-else @click="exportController?.reset()">关闭</button></div>
    <div v-if="snapshot&&!['ready','dirty','saving'].includes(snapshot.status)" class="studio-storage-error"><span>{{status}}</span><button @click="save(true)">重试保存</button><button @click="downloadCurrent">下载恢复数据</button><button @click="reloadRemote">载入最新</button></div>
    <div v-if="message" class="studio-storage-error" role="alert">{{message}}<button v-if="startupFailed" @click="bootstrap">重新连接</button><button v-if="pendingContent" @click="applyContent([])">重试保存修改</button><button v-if="pendingRendering" @click="configureLayout()">重试同一排版</button><button v-if="pendingRestore" @click="nativeAction(pendingRestore.direction)">重试{{pendingRestore.direction==='undo'?'撤销':'重做'}}</button><button @click="message=''" aria-label="关闭提示">×</button></div>

    <section v-if="mappingOpen" ref="mappingPanel" class="native-mapping-review" role="dialog" aria-modal="true" aria-label="业务属性映射">
      <h2>业务属性映射</h2><p>逐项设置业务身份与归属；其余元素须明确标为装饰。验证通过后新增修订，原画布保留在历史中。</p><p v-if="!mappingEnabled">当前映射能力尚未启用，可查看或下载属性方案，不会转换。</p>
      <label>业务类型<select v-model="mappingKind" :disabled="mappingSubmitted" @change="mappingChanged"><option v-for="kind in supportedKinds" :key="kind" :value="kind">{{kindLabels[kind]}}</option></select></label><button :disabled="mappingSubmitted" @click="mappingDecorations">将剩余元素明确标为装饰</button>
      <table><thead><tr><th>原生元素</th><th>用途</th><th>业务属性</th></tr></thead><tbody><tr v-for="row in mappingRows" :key="row.cellId"><td>{{row.label||row.cellId}}<small>{{row.cellId}} · {{row.kind}}</small><small v-if="row.kind==='edge'">{{row.sourceCellId||'未连接'}} → {{row.targetCellId||'未连接'}}</small></td><td><select v-model="row.role" :disabled="mappingSubmitted" :aria-label="'元素用途 '+row.cellId" @change="mappingChanged"><option value="">请选择</option><option value="decoration">装饰</option><template v-if="row.kind==='vertex'"><option value="title">文档标题</option><option value="node">业务节点</option><option value="lane">角色</option><option value="phase">阶段</option><option value="group">业务分层</option></template><template v-else><option value="edge">业务连接</option><option value="parent-edge">脑图父子线</option></template></select></td><td><fieldset :disabled="mappingSubmitted" @input="mappingChanged" @change="mappingChanged"><template v-if="['node','edge','lane','phase','group'].includes(row.role)"><input v-model="row.businessId" placeholder="业务ID" :aria-label="'业务ID '+row.cellId"><input v-model="row.label" placeholder="可见名称" :aria-label="'名称 '+row.cellId"></template><template v-if="row.role==='node'"><select v-model="row.nodeKind" :aria-label="'节点类型 '+row.cellId"><option value="">选择节点类型</option><option v-for="kind in mappingNodeKinds" :key="kind" :value="kind">{{nodeLabels[kind]}}</option></select><input v-model="row.laneId" placeholder="角色ID"><input v-model="row.phaseId" placeholder="阶段ID"><input v-model="row.groupId" placeholder="分层ID"><input v-model="row.parentId" placeholder="父主题ID"></template><template v-if="row.role==='edge'"><input v-model="row.sourceId" placeholder="源业务ID"><input v-model="row.targetId" placeholder="目标业务ID"><select v-model="row.edgeKind"><option value="flow">业务流</option><option value="feedback">反馈</option></select></template><input v-if="row.role==='parent-edge'" v-model="row.childId" placeholder="子主题业务ID"><select v-if="row.role==='group'" v-model="row.groupKind"><option value="layer">普通分层</option><option value="governance">治理分层</option></select></fieldset></td></tr></tbody></table>
      <p v-if="mappingPreview">已校验 {{mappingPreview.nodes}} 个业务节点、{{mappingPreview.edges}} 条业务连接；质量 {{mappingPreview.quality.score}} 分{{mappingPreview.quality.passed?'':'（保留人工草稿问题）'}}。</p><p v-if="mappingSubmitted">转换结果未确认，请沿用同一请求重试，不要重复创建图形。</p>
      <button :disabled="!mappingEnabled||busy||mappingSubmitted" @click="previewMapping">校验属性</button><button v-if="mappingPreview" :disabled="busy" @click="confirmMapping">{{mappingSubmitted?'重试同一转换':'确认转换并新增修订'}}</button><button @click="downloadMapping">下载属性方案</button><button :disabled="busy||mappingSubmitted" @click="closeMapping">取消</button>
    </section>
    <div class="studio-workarea"><div class="studio-canvas-area">
      <div v-if="displayId" class="studio-toolbar">
        <button v-if="displayKind" class="studio-text-btn outline-toggle" :disabled="busy||!ready" :aria-pressed="outlineOpen" title="大纲与查找（Ctrl+F）" @click="showOutline"><Icon name="outline" :size="16"/>大纲</button>
        <template v-if="!props.readOnly"><button class="studio-icon" title="撤销（Ctrl+Z）" aria-label="撤销" :disabled="busy||!ready" @click="nativeAction('undo')"><Icon name="undo" :size="17"/></button><button class="studio-icon" title="重做（Ctrl+Shift+Z）" aria-label="重做" :disabled="busy||!ready" @click="nativeAction('redo')"><Icon name="redo" :size="17"/></button><i class="studio-divider"/><button v-if="displayKind" class="studio-text-btn" :disabled="busy||!ready" @click="addNode()"><Icon name="plus" :size="16"/>{{['architecture','technical'].includes(displayKind)?'模块':displayKind==='mindmap'?'子主题':displayKind==='dataflow'?'卡片':'节点'}}</button><button v-if="displayKind==='mindmap'" class="studio-text-btn" title="Enter" :disabled="busy||!ready" @click="addNode('sibling')">同级主题</button>
        <button v-if="displayKind" class="studio-text-btn compact-tool" :disabled="busy||!ready" :title="selectedIds.length?'为当前选中内容添加说明（说明保持独立，可移动和编辑）':'添加独立说明文字'" aria-label="添加说明文字" @click="addNote"><Icon name="text" :size="16"/>说明</button>
        <button v-if="displayKind" class="studio-text-btn compact-tool" :disabled="busy||!ready" title="连接节点与编辑结构" aria-label="连线与结构" @click="openProperties('structure')"><Icon name="links" :size="16"/></button>
        <div class="studio-export-wrap" @click.stop><button ref="groupTrigger" class="studio-text-btn" :disabled="!ready||busy" @click="exportOpen=false;groupMenuOpen=!groupMenuOpen"><Icon name="group" :size="16"/>分组<Icon name="chevron" :size="12"/></button><div v-if="groupMenuOpen" ref="groupMenuPanel" class="studio-menu"><button @click="groupSelection()">分组选中元素（Ctrl+G）</button><button @click="groupSelection(true)">取消分组（Ctrl+Shift+G）</button></div></div></template><i class="studio-divider"/><button class="studio-text-btn fit-tool" aria-label="适合画布" title="适合画布" :disabled="!ready||busy" @click="nativeAction('fit')"><Icon name="layout" :size="16"/>适合画布</button><div v-if="!props.readOnly" class="studio-toolbar-end"><button v-if="displayKind" class="studio-text-btn" :disabled="!ready||busy||!layoutEnabled" @click="requestLayout()"><Icon name="layout" :size="16"/>自动排版</button><div v-if="displayKind" class="studio-direction-switch" role="group" aria-label="排版方向"><button :aria-pressed="orientation==='vertical'" title="纵向排版" :disabled="!ready||busy||!layoutEnabled||!!layoutConfirmation||!!pendingRendering" @click="requestLayout('vertical')"><Icon name="direction-vertical" :size="15"/><span>纵向</span></button><button :aria-pressed="orientation==='horizontal'" title="横向排版" :disabled="!ready||busy||!layoutEnabled||!!layoutConfirmation||!!pendingRendering" @click="requestLayout('horizontal')"><Icon name="direction-horizontal" :size="15"/><span>横向</span></button></div><button v-if="displayMode==='canvas-only'" class="studio-text-btn" :disabled="busy||!ready" @click="openMapping">业务属性映射</button></div></div>
      <section class="native-editor native-studio-canvas" :inert="(busy&&!layoutLoading)||mappingOpen||(props.readOnly&&!!sessionKey)||editorSafetyPaused"><DrawioViewport ref="host" @selection-changed="selectionChanged" :warmup-key="enabled?rootId:undefined" :appearance="appearance" :loading="viewportLoading" :layout-loading="layoutLoading" :layout-loading-label="layoutLoadingLabel" :collaboration="Boolean(props.collaborationUserId)" :session-key="sessionKey" :initial-x-m-l="initialXML" :title="title" @ready="hostReady" @history-requested="nativeAction" @xml="xml" @save-requested="requested" @error="hostError"><FlyMindWelcome :read-only="props.readOnly" :disabled="!enabled||viewportLoading||busy" :items="items" :kinds="supportedKinds" :labels="kindLabels" @create="openNew(null,$event)" @assistant="toggleAssistant" @import="openImport()" @open="open" @connect="openAgentConnect" @team="teamEntry()" /></DrawioViewport></section>
    </div>
    <DiagramOutline v-if="outlineOpen&&propertyContent" :key="currentId" :content="propertyContent" :active="propertyId" :disabled="busy||viewportLoading||!ready" :read-only="props.readOnly" :collapsed-ids="outlineCollapsedIds" @close="outlineOpen=false" @select="goToSelection" @insert="addNode" @properties="openProperties()" @rename="outlineRename" @reparent="outlineReparent" @toggle-branch="toggleOutlineBranch"/>
    <StudioAssistant v-if="assistantOpen&&client&&!props.readOnly&&displayMode!=='canvas-only'" :client="client" :team-id="teamId" :diagram-id="currentId" :kind="currentKind" :content="propertyContent" :selection="selectedIds" :appearance="appearance" :groups="sidebarGroups" :labels="kindLabels" :kinds="supportedKinds" :disabled="busy||viewportLoading||switching" :revision="snapshot?.baseRevision" :checkpoint="checkpoint" :apply="acceptAI" @close="assistantOpen=false" @connect="openAgentConnect" @refresh="syncAgent"/>
    <aside v-if="inspectorOpen&&displayKind" class="studio-inspector"><div class="studio-inspector-heading"><div class="property-tabs"><button :aria-pressed="inspectorTab==='node'" @click="inspectorTab='node'">节点属性</button><button :aria-pressed="inspectorTab==='structure'" @click="inspectorTab='structure'">连线与结构</button></div><button class="studio-icon" aria-label="关闭属性" @click="inspectorOpen=false"><Icon name="close" :size="15"/></button></div><div class="studio-inspector-content" :inert="props.readOnly">
      <StructureFields v-if="propertyContent&&inspectorTab==='structure'" :key="currentId" :content="propertyContent" :horizontal="orientation==='horizontal'" :selected="propertyId" :disabled="busy||viewportLoading||!!pendingContent" :apply="applyContent"/>
      <template v-else>
      <label v-if="!viewportLoading&&currentId" class="studio-field">图形所属分组<select aria-label="图形所属分组" :value="sidebar.assignments[currentId]||''" :disabled="busy" @change="sidebar.moveToWorkspaceGroup(currentId,($event.target as HTMLSelectElement).value||null)"><option value="">未分组</option><option v-for="group in sidebar.workspaceGroups" :key="group.id" :value="group.id">{{group.name}}</option></select></label><fieldset v-if="batchStyleIds.length>1" class="studio-inspector-fields" :disabled="busy||viewportLoading"><legend>批量样式 · 已选 {{batchStyleIds.length}} 项</legend><div style="display:grid;grid-template-columns:auto 1fr;gap:8px 10px;align-items:center;margin:8px 0"><label class="studio-checkbox"><input v-model="batchStyle.fill" type="checkbox"/>填充</label><input v-model="batchStyle.fillColor" type="color" aria-label="批量填充颜色"/><label class="studio-checkbox"><input v-model="batchStyle.stroke" type="checkbox"/>边框</label><input v-model="batchStyle.strokeColor" type="color" aria-label="批量边框颜色"/><label class="studio-checkbox"><input v-model="batchStyle.font" type="checkbox"/>文字</label><input v-model="batchStyle.fontColor" type="color" aria-label="批量文字颜色"/><label class="studio-checkbox"><input v-model="batchStyle.size" type="checkbox"/>字号</label><input v-model.number="batchStyle.fontSize" type="number" min="10" max="48" step="1" aria-label="批量字号"/></div><button type="button" class="studio-secondary" @click="applyBatchStyle">应用到所选节点</button><p v-if="batchStyleMessage" role="status" style="margin:6px 0 0;color:var(--ui-muted);font-size:12px">{{batchStyleMessage}}</p><p style="margin:6px 0 0;color:var(--ui-muted);font-size:12px">仅修改原生颜色/字号，可撤销；业务身份、类型和关联语义不变。</p></fieldset><fieldset v-if="propertyContent" class="studio-inspector-fields" :disabled="busy" :style="{visibility:viewportLoading?'hidden':undefined}"><label class="studio-field">节点<select v-model="propertyId" @change="goToSelection(propertyId)"><option value="">选择节点</option><option v-for="node in propertyContent.nodes" :key="node.id" :value="node.id">{{node.label||node.id}}</option></select></label><template v-if="propertyNode"><label class="studio-field">文字<textarea :key="propertyNode.id" :value="propertyText('label')" @input="inputProperty('label',$event)" rows="3" @change="updateProperty('label',($event.target as HTMLTextAreaElement).value)"/></label><label class="studio-field">类型<select :value="propertyNode.kind" @change="updateProperty('kind',($event.target as HTMLSelectElement).value)"><option v-for="kind in ['architecture','technical'].includes(propertyContent.kind)?['module','note']:propertyContent.kind==='mindmap'?['topic','note']:propertyContent.kind==='dataflow'?['card','note']:['task','decision','start','end','note']" :key="kind" :value="kind">{{kind}}</option></select></label><template v-if="propertyContent.kind==='swimlane'"><label class="studio-field">所属泳道<select :value="propertyNode.laneId" @change="updateProperty('laneId',($event.target as HTMLSelectElement).value)"><option v-for="lane in propertyContent.lanes" :key="lane.id" :value="lane.id">{{lane.label}}</option></select></label><label class="studio-field">阶段<select :value="propertyNode.phaseId" @change="updateProperty('phaseId',($event.target as HTMLSelectElement).value)"><option v-for="phase in propertyContent.phases" :key="phase.id" :value="phase.id">{{phase.label}}</option></select></label></template><label v-if="['architecture','technical'].includes(propertyContent.kind)" class="studio-field">所属分组<select :value="propertyNode.groupId" @change="updateProperty('groupId',($event.target as HTMLSelectElement).value||null)"><option v-if="propertyContent.kind==='technical'" value="">不分组</option><option v-for="group in propertyContent.groups" :key="group.id" :value="group.id">{{group.label}}</option></select></label><label v-if="propertyContent.kind==='mindmap'&&propertyNode.parentId" class="studio-field">父主题<select :value="propertyNode.parentId" @change="updateProperty('parentId',($event.target as HTMLSelectElement).value)"><option v-for="node in eligibleParents" :key="node.id" :value="node.id">{{node.label}}</option></select></label><label v-if="propertyContent.kind==='architecture'" class="studio-field">模块条目<textarea :value="propertyText('items')" @input="inputProperty('items',$event)" rows="5" @change="updateProperty('items',($event.target as HTMLTextAreaElement).value.split('\n').filter(s=>s.trim()))"/></label><label v-if="propertyContent.kind==='architecture'" class="studio-field">标记<input :value="propertyText('badge')" @input="inputProperty('badge',$event)" @change="updateProperty('badge',($event.target as HTMLInputElement).value)"/></label><label v-if="propertyContent.kind==='technical'" class="studio-field">技术标识<input :value="propertyText('technology')" @input="inputProperty('technology',$event)" @change="updateProperty('technology',($event.target as HTMLInputElement).value.trim().toLowerCase()||null)" placeholder="例如 nginx、docker、mysql"/></label><label class="studio-field">说明<textarea :value="propertyText('description')" @input="inputProperty('description',$event)" @change="updateProperty('description',($event.target as HTMLTextAreaElement).value)"/></label></template><button class="studio-secondary" @click="addNode()"><Icon name="plus" :size="15"/>新增{{propertyContent.kind==='mindmap'?'子主题':'节点'}}</button><button v-if="currentKind==='mindmap'&&propertyNode?.parentId" class="studio-text-btn" :disabled="busy||deletingBranch" @click="deleteCurrentBranch">删除当前分支</button><button v-if="pendingContent" class="studio-secondary" @click="applyContent([])">重试保存修改</button></fieldset><p v-else class="studio-property-empty">选择图形元素后查看属性。<button class="studio-text-btn" :disabled="busy||viewportLoading||!ready||!displayKind" @click="openProperties()">读取属性</button></p></template></div></aside></div>
    </main>
    <div v-if="layoutConfirmation" class="studio-overlay" @click.self="layoutConfirmation=undefined">
      <section ref="layoutPanel" class="studio-dialog studio-group-dialog" :class="{'studio-layout-preview-dialog':layoutConfirmation.preview}" role="dialog" aria-modal="true" aria-label="自动排版" @keydown.esc="layoutConfirmation=undefined">
        <div class="studio-dialog-heading"><h2>{{ layoutConfirmation.preview?'排版预览':'自动排版' }}</h2><button class="studio-icon" aria-label="关闭排版" @click="layoutConfirmation=undefined"><Icon name="close"/></button></div>
        <div v-if="layoutConfirmation.preview" class="studio-layout-preview-canvas" inert>
          <DrawioHost ref="layoutPreviewHost" :session-key="layoutConfirmation.sessionKey+':layout-preview'" :initial-x-m-l="layoutConfirmation.preview.xml" :appearance="appearance" @ready="layoutPreviewReady=true;layoutPreviewHost?.fit()" @error="layoutConfirmation=undefined;fail(new Error('排版预览无法加载，原图仍可继续编辑'))"/>
        </div>
        <p v-else-if="busy" role="status">正在生成预览…</p>
        <p v-else>仅整理连线会保留节点位置。整图排版会重新安排节点和连线。</p>
        <div class="studio-dialog-actions">
          <button class="studio-secondary" @click="layoutConfirmation=undefined">取消</button>
          <template v-if="!layoutConfirmation.preview">
            <button v-if="!layoutConfirmation.orientation&&(currentKind==='swimlane'||currentKind==='flowchart')" class="studio-primary" :disabled="busy" @click="previewLayout(true)">预览仅整理连线</button>
            <button class="studio-secondary" :disabled="busy" @click="previewLayout()">预览整图排版</button>
          </template>
          <button v-else class="studio-primary" :disabled="busy||!layoutPreviewReady" @click="confirmLayout">应用排版</button>
        </div>
      </section>
    </div>
    <div v-if="newOpen" class="studio-overlay" @click.self="closeCreate">
      <form ref="createPanel" class="studio-dialog studio-create" role="dialog" aria-modal="true" aria-label="新建图形" @keydown.esc.prevent="closeCreate" @submit.prevent="createNamed">
        <div class="studio-dialog-heading"><h2>新建图形</h2><button type="button" class="studio-icon" :disabled="busy" @click="closeCreate" aria-label="关闭新建图形"><Icon name="close"/></button></div>
        <label class="studio-field">图形名称<input ref="newName" v-model="newTitle" :disabled="busy" maxlength="160" required aria-label="新图名称" autocomplete="off"/></label>
        <div class="studio-type-grid" role="group" aria-label="图形类型">
          <button v-for="kind in supportedKinds" :key="kind" type="button" :aria-label="kindLabels[kind]" :aria-pressed="createKind===kind" :disabled="busy" @click="selectCreateKind(kind)"><DiagramPreview :kind="kind"/><strong>{{kindLabels[kind]}}</strong></button>
        </div>
        <label class="studio-field">分组<select v-model="newGroupId" aria-label="新图分组" :disabled="busy"><option :value="null">不分组</option><option v-for="group in sidebarGroups" :key="group.id" :value="group.id">{{group.name}}</option></select></label>
        <label class="studio-checkbox"><input v-model="useExample" type="checkbox" :disabled="busy"/>使用示例数据</label>
        <p v-if="createError" class="create-error" role="alert">{{createError}}</p>
        <div class="studio-dialog-actions"><button type="button" class="studio-secondary" :disabled="busy" @click="closeCreate">取消</button><button type="submit" class="studio-primary" :disabled="busy||!newTitle.trim()">{{busy?'正在打开…':createError?'重试':'创建图形'}}</button></div>
      </form>
    </div>
    <div v-if="recoveriesOpen" class="studio-overlay" @click.self="recoveriesOpen=false"><section ref="recoveriesPanel" class="studio-dialog studio-group-dialog" role="dialog" aria-modal="true" aria-label="待恢复内容"><div class="studio-dialog-heading"><h2>待恢复内容</h2><button class="studio-icon" aria-label="关闭待恢复内容" @click="recoveriesOpen=false"><Icon name="close"/></button></div><article v-for="draft in drafts" :key="JSON.stringify(draftKey(draft))" class="studio-group-row"><span>{{items.find(i=>i.id===draft.diagramId)?.title||draft.diagramId}} · r{{draft.baseRevision}}</span><button :disabled="draft.dataRootId!==rootId||busy" @click="restore(draft);recoveriesOpen=false">恢复</button><button @click="download(recoveryDownload(draft))">下载</button><button @click="remove(draft)">移除</button></article><p v-if="!drafts.length">暂无待恢复内容</p></section></div>
    <NativeActivityDialog v-if="client" ref="activityDialog" :client="client" :diagrams="items" />
    <FlyMindDocumentation :open="documentationOpen" :appearance="appearance" @close="documentationOpen=false" @start-tour="startTour" @connect-agent="openAgentConnect" />
    <FlyMindAgentConnect :open="agentConnectOpen" :appearance="appearance" :context="{diagramId:currentId,title,teamId:props.teamId}" @close="agentConnectOpen=false" @confirmed="agentConfirmed" />
    <FlyMindOnboarding :open="tourOpen" :progress="onboarding" :read-only="props.readOnly" :cloud="!!props.teamId" :has-diagram="!!currentId" :can-invite="props.canInviteTeam" :working="tourWorking" :message="tourMessage" @close="tourOpen=false" @later="laterTour" @skip="skipTourStep" @select="setTour({...onboarding,step:$event})" @action="tourAction" />
    <NativeImportDialog v-if="client" ref="importsDialog" :client="client" :groups="sidebarGroups" @changed="refreshList().catch(fail)" @open="openImported" @pending="importPending=$event" />
  </div>
</template>
<style scoped>
.studio-dialog.studio-create{width:min(610px,95vw);max-height:92dvh;overflow:auto;padding:24px}
.studio-create .studio-type-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:18px 0}
.studio-create .studio-type-grid button{display:flex;flex-direction:column;gap:6px;padding:6px 6px 10px;min-width:0}
.studio-create .studio-type-grid svg{height:78px}
.studio-create .studio-type-grid button[aria-pressed=true]{outline:2px solid var(--ui-accent);outline-offset:-2px}
.create-error{color:var(--ui-danger);overflow-wrap:anywhere}
.sidebar-toggle{flex-shrink:0}
.studio-workarea{position:relative}
.studio-canvas-area{container:canvas / inline-size}
.studio-root .studio-toolbar{flex-wrap:wrap;white-space:nowrap;height:auto;padding-block:7px;align-content:center}
.studio-root .studio-toolbar .compact-tool{padding:0 7px}
.studio-root .studio-toolbar .studio-export-wrap{margin-left:0}
.studio-root .studio-toolbar .studio-menu{right:auto;left:0;top:34px}
.studio-export-options{display:grid;gap:7px;min-width:168px;margin-top:6px;padding:9px 10px;border-top:1px solid var(--ui-border);color:var(--ui-muted);font-size:12px;text-align:left}
.studio-export-options strong{color:var(--ui-text);font-size:12px}
.studio-export-options label{display:flex;align-items:center;gap:7px;white-space:nowrap}
.studio-export-options select{margin-left:auto;max-width:72px;padding:2px 4px}
.property-tabs{display:flex;gap:4px}
.studio-root .property-tabs button{height:32px;padding:0 9px}
.property-tabs button[aria-pressed=true],.studio-root button.outline-toggle[aria-pressed=true]{background:var(--ui-active);color:var(--ui-accent)}
.studio-root .studio-header{height:56px;gap:8px;padding:0 14px}
.studio-root .studio-document-name{flex:1;min-width:0}
.studio-root .studio-header input{width:100%}
@container canvas (max-width:920px){
  .studio-root .studio-toolbar .fit-tool{font-size:0;gap:0}
  .studio-root .studio-toolbar{gap:2px;padding-inline:6px}
  .studio-root .studio-toolbar .studio-text-btn{padding-inline:5px}
}
@container canvas (max-width:745px){
  .studio-root .studio-toolbar-end{flex-basis:100%;justify-content:flex-end;padding-top:4px;border-top:1px solid var(--ui-border)}
  .studio-root .studio-toolbar{overflow:visible}
}
@media(max-width:1180px){.studio-root .studio-header .studio-save-state{display:none}.studio-root .studio-header .studio-kind{display:none}}
@media(max-width:1000px){
  .studio-root .studio-inspector{position:absolute;top:0;right:0;bottom:0;z-index:6;box-shadow:var(--ui-shadow);width:min(308px,90vw)}
}
@media(max-width:710px){
  .studio-root .studio-header{padding-inline:6px;gap:2px}
  .studio-root .studio-header-actions{gap:1px}
  .studio-root .studio-header .studio-export-wrap{margin-left:1px}
  .studio-root .studio-header .studio-text-btn{padding:0 4px;font-size:0;gap:0}
  .studio-root .studio-header .studio-document-name input{min-width:30px;font-size:13px!important}
  .studio-root .studio-header .studio-primary{padding:7px!important;gap:3px}
  .studio-root :deep(.workspace-sidebar){position:absolute;left:0;top:0;bottom:0;z-index:12;box-shadow:var(--ui-shadow)}
}
.studio-root .studio-header .assistant-toggle{color:var(--ui-accent);background:var(--ui-active);white-space:nowrap;font-weight:600}
@media(max-width:600px){.studio-create .studio-type-grid{grid-template-columns:repeat(2,1fr)}.studio-create .studio-type-grid svg{height:46px}}

.studio-layout-direction{height:28px;border:1px solid #e1e5ed;border-radius:6px;background:#fff;color:#667286;font-size:11px;padding:2px 5px}.native-studio-canvas{flex:1;min-height:0;display:flex;flex-direction:column}.native-studio-canvas :deep(.drawio-host){flex:1;min-height:0}.native-type-preview{display:flex;align-items:center;justify-content:center;color:#8e86c9;background:#f2f1fa;height:120px}.native-import-review,.native-mapping-review{position:fixed;z-index:100;inset:10vh 12vw;background:white;border:1px solid #e4e8ef;border-radius:12px;padding:24px;overflow:auto;box-shadow:0 15px 80px #26334944}
</style>
