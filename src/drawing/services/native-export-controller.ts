import type {NativeExportJob,NativeExportOptions} from './native-types'
import {NativeApiError} from './native-types'
import {mindmapMarkdown} from './export-outline'

export type ExportFormat='png'|'svg'|'drawio'|'json'|'project.json'|'markdown'
type ImageFormat='png'|'svg'
/** options 参与渲染身份：同修订的白色背景缓存不能回答透明背景请求。delivery 只是交付方式（复制到剪贴板），字节相同，不参与缓存身份。 */
export type ExportTarget=Readonly<{dataRootId:string;diagramId:string;revision:number;format:ExportFormat;delivery?:'copy';options?:Readonly<NativeExportOptions>}>
type Pending={target:ExportTarget;requestId:string;sourceJobId?:string}
export type ExportView={phase:'idle'|'working'|'failed'|'done';message:string;revision?:number}
export const EXPORT_SUCCESS_CACHE_LIMIT=32
export const EXPORT_UNCERTAIN_REQUEST_LIMIT=128
export interface ExportClient {
  exportSource(id:string,input:{expectedRevision:number;format:'drawio'|'json'|'project.json'}):Promise<{filename:string;mediaType:string;contents:string}>
  createExport(id:string,input:{expectedRevision:number;requestId:string;options?:NativeExportOptions}):Promise<NativeExportJob>
  retryExport(id:string,input:{requestId:string}):Promise<NativeExportJob>
  exportJob(id:string):Promise<NativeExportJob>
  exportFile(id:string,format:ImageFormat):Promise<Blob>
}

/** Isolates late responses from switched diagrams and keeps request IDs for uncertain submissions. */
export class NativeExportController {
  private generation=0
  private timer:ReturnType<typeof setTimeout>|undefined
  private target:ExportTarget|undefined
  private pending:Pending|undefined
  private job:NativeExportJob|undefined
  private cache=new Map<string,NativeExportJob>()
  private requests=new Map<string,Pending>()
  private running=false
  constructor(private client:ExportClient,private changed:(view:ExportView)=>void,private download:(blob:Blob,filename:string)=>void,private uuid=()=>crypto.randomUUID(),private clipboard?:(blob:Blob)=>Promise<void>){}
  private async bounded<T>(work:Promise<T>):Promise<T>{
    let timer:ReturnType<typeof setTimeout>|undefined
    try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new NativeApiError('导出请求超时，请重试',0,'NETWORK_ERROR')),30000)})])}finally{clearTimeout(timer)}
  }
  private key(target:ExportTarget){return JSON.stringify([target.dataRootId,target.diagramId,target.revision,target.options?.background??null,target.options?.scale??null])}
  private validateJob(job:NativeExportJob,target:ExportTarget,expectedId?:string){
    if(job.diagramId!==target.diagramId||job.revision!==target.revision||job.dataRootId!==target.dataRootId)throw new Error('导出任务与当前图形或修订不一致')
    if(expectedId!==undefined&&job.id!==expectedId)throw new Error('导出任务与查询任务不一致')
  }
  private failureMessage(job:NativeExportJob){
    const code=job.error?.code
    if(code&&(code.includes('MEMORY_PRESSURE')||code.includes('MEMORY_LOW')))return '可用内存不足，稍后重试，或先导出工作区文件'
    return job.error?.message||'导出失败'
  }
  private remember(key:string,job:NativeExportJob){
    if(this.cache.has(key))this.cache.delete(key)
    else if(this.cache.size>=EXPORT_SUCCESS_CACHE_LIMIT){const oldest=this.cache.keys().next().value;if(oldest!==undefined)this.cache.delete(oldest)}
    this.cache.set(key,job)
  }
  /** 复制交付绝不丢弃已渲染字节：剪贴板缺失、权限拒绝或写入失败都回退到原下载回调。仅 PNG 支持复制；写剪贴板期间切图/新导出使代次失效时不补下载。 */
  private async deliver(blob:Blob,filename:string,target:ExportTarget,valid:()=>boolean):Promise<ExportView|undefined>{
    if(target.delivery!=='copy'||target.format!=='png'){this.download(blob,filename);return undefined}
    if(this.clipboard){
      const png=blob.type==='image/png'?blob:new Blob([blob],{type:'image/png'})
      try{await this.clipboard(png);return {phase:'done',message:'已复制 PNG 到剪贴板',revision:target.revision}}
      catch{/* 剪贴板不可用或权限拒绝：回退下载，不丢失已渲染导出 */}
    }
    if(!valid())return undefined
    this.download(blob,filename)
    return {phase:'done',message:(this.clipboard?'剪贴板写入失败':'剪贴板不可用')+'，已改为下载 PNG',revision:target.revision}
  }
  get retryTarget():Readonly<ExportTarget>|undefined{return this.target}
  reset(){this.generation++;clearTimeout(this.timer);this.target=undefined;this.pending=undefined;this.job=undefined;this.running=false;this.changed({phase:'idle',message:''})}
  async start(target:ExportTarget){
    if(this.running)return
    this.reset();this.target={...target,...(target.options?{options:{...target.options}}:{})}
    await this.run()
  }
  async retry(){if(this.running||!this.target)return;await this.run()}
  private async run(){
    const target=this.target;if(!target)return
    const generation=this.generation,valid=()=>generation===this.generation
    this.running=true;this.changed({phase:'working',message:'正在导出…',revision:target.revision})
    let outcome:ExportView|undefined
    try{
      if(target.format==='markdown'){
        const file=await this.bounded(this.client.exportSource(target.diagramId,{expectedRevision:target.revision,format:'json'}))
        if(valid()){
          const markdown=mindmapMarkdown(JSON.parse(file.contents))
          const filename=file.filename.endsWith('.json')?file.filename.slice(0,-'.json'.length)+'.md':file.filename+'.md'
          this.download(new Blob([markdown],{type:'text/markdown;charset=utf-8'}),filename)
        }
      }else if(target.format==='drawio'||target.format==='json'||target.format==='project.json'){
        const file=await this.bounded(this.client.exportSource(target.diagramId,{expectedRevision:target.revision,format:target.format}))
        if(valid())this.download(new Blob([file.contents],{type:file.mediaType}),file.filename)
      }else{
        const key=this.key(target)
        let job=this.job??this.cache.get(key)
        if(job){
          try{this.validateJob(job,target)}
          catch(error){
            if(this.job===job)this.job=undefined
            if(this.cache.get(key)===job)this.cache.delete(key)
            throw error
          }
        }
        this.pending=this.pending??this.requests.get(key)
        if((job?.status==='failed'||!job)&&!this.pending&&this.requests.size>=EXPORT_UNCERTAIN_REQUEST_LIMIT)throw new NativeApiError('尚有过多导出提交结果未确认，请稍后重试',429,'EXPORT_REQUEST_BACKLOG')
        if(job?.status==='failed'&&!this.pending)this.pending={target,requestId:this.uuid(),sourceJobId:job.id}
        if(!job&&!this.pending)this.pending={target,requestId:this.uuid()}
        if(this.pending){
          const pending=this.pending
          this.requests.set(key,pending)
          let submitted:NativeExportJob
          try{submitted=pending.sourceJobId?await this.bounded(this.client.retryExport(pending.sourceJobId,{requestId:pending.requestId})):await this.bounded(this.client.createExport(target.diagramId,{expectedRevision:target.revision,requestId:pending.requestId,...(target.options?{options:{...target.options}}:{})}))}
          catch(error){if(valid()&&error instanceof NativeApiError&&!error.uncertain){this.pending=undefined;this.requests.delete(key)};throw error}
          if(!valid())return
          this.validateJob(submitted,target)
          this.pending=undefined;this.requests.delete(key);this.job=submitted;this.remember(key,submitted)
          job=submitted
        }
        if(!job)throw new Error('导出任务不可用')
        if(job.status==='queued'||job.status==='running'){
          this.job=job
          const queriedId=job.id
          job=await this.bounded(this.client.exportJob(queriedId))
          if(!valid())return
          this.validateJob(job,target,queriedId)
          this.job=job;this.remember(key,job)
          if(job.status==='queued'||job.status==='running'){
            this.running=false;this.changed({phase:'working',message:job.status==='queued'?'等待导出…':'正在生成图片…',revision:target.revision})
            this.timer=setTimeout(()=>void this.run(),700);return
          }
        }
        if(job.status==='failed')throw new Error(this.failureMessage(job))
        this.validateJob(job,target)
        const file=job.files?.[target.format]
        if(!file)throw new Error('导出文件缺失，请重试')
        this.remember(this.key(target),job)
        let blob:Blob
        try{blob=await this.bounded(this.client.exportFile(job.id,target.format))}catch(error){if(valid()&&error instanceof NativeApiError&&['EXPORT_ARTIFACT_MISSING','EXPORT_ARTIFACT_CORRUPT','EXPORT_MANIFEST_INVALID'].includes(error.code)){this.cache.delete(this.key(target));this.job=undefined}throw error}
        if(valid())outcome=await this.deliver(blob,file.filename,target,valid)
      }
      if(valid()){this.target=undefined;this.job=undefined;this.changed(outcome??{phase:'idle',message:''})}
    }catch(error){if(valid())this.changed({phase:'failed',message:error instanceof Error?error.message:String(error),revision:target.revision})}
    finally{if(valid())this.running=false}
  }
}
