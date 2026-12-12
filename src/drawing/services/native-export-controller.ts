import type {NativeExportJob} from './native-types'
import {NativeApiError} from './native-types'

export type ExportFormat='png'|'svg'|'drawio'|'json'|'project.json'
type ImageFormat='png'|'svg'
type Target={dataRootId:string;diagramId:string;revision:number;format:ExportFormat}
type Pending={target:Target;requestId:string;sourceJobId?:string}
export type ExportView={phase:'idle'|'working'|'failed';message:string;revision?:number}
export interface ExportClient {
  exportSource(id:string,input:{expectedRevision:number;format:'drawio'|'json'|'project.json'}):Promise<{filename:string;mediaType:string;contents:string}>
  createExport(id:string,input:{expectedRevision:number;requestId:string}):Promise<NativeExportJob>
  retryExport(id:string,input:{requestId:string}):Promise<NativeExportJob>
  exportJob(id:string):Promise<NativeExportJob>
  exportFile(id:string,format:ImageFormat):Promise<Blob>
}

/** Isolates late responses from switched diagrams and keeps request IDs for uncertain submissions. */
export class NativeExportController {
  private generation=0
  private timer:ReturnType<typeof setTimeout>|undefined
  private target:Target|undefined
  private pending:Pending|undefined
  private job:NativeExportJob|undefined
  private cache=new Map<string,NativeExportJob>()
  private requests=new Map<string,Pending>()
  private running=false
  constructor(private client:ExportClient,private changed:(view:ExportView)=>void,private download:(blob:Blob,filename:string)=>void,private uuid=()=>crypto.randomUUID()){}
  private async bounded<T>(work:Promise<T>):Promise<T>{
    let timer:ReturnType<typeof setTimeout>|undefined
    try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new NativeApiError('导出请求超时，请重试',0,'NETWORK_ERROR')),30000)})])}finally{clearTimeout(timer)}
  }
  private key(target:Target){return JSON.stringify([target.dataRootId,target.diagramId,target.revision])}
  reset(){this.generation++;clearTimeout(this.timer);this.target=undefined;this.pending=undefined;this.job=undefined;this.running=false;this.changed({phase:'idle',message:''})}
  async start(target:Target){
    if(this.running)return
    this.reset();this.target=target
    await this.run()
  }
  async retry(){if(this.running||!this.target)return;await this.run()}
  private async run(){
    const target=this.target;if(!target)return
    const generation=this.generation,valid=()=>generation===this.generation
    this.running=true;this.changed({phase:'working',message:'正在导出…',revision:target.revision})
    try{
      if(target.format==='drawio'||target.format==='json'||target.format==='project.json'){
        const file=await this.bounded(this.client.exportSource(target.diagramId,{expectedRevision:target.revision,format:target.format}))
        if(valid())this.download(new Blob([file.contents],{type:file.mediaType}),file.filename)
      }else{
        const key=this.key(target)
        let job=this.job??this.cache.get(key)
        this.pending=this.pending??this.requests.get(key)
        if(job?.status==='failed'&&!this.pending)this.pending={target,requestId:this.uuid(),sourceJobId:job.id}
        if(!job&&!this.pending)this.pending={target,requestId:this.uuid()}
        if(this.pending){
          const pending=this.pending
          this.requests.set(key,pending)
          try{job=pending.sourceJobId?await this.bounded(this.client.retryExport(pending.sourceJobId,{requestId:pending.requestId})):await this.bounded(this.client.createExport(target.diagramId,{expectedRevision:target.revision,requestId:pending.requestId}))}
          catch(error){if(valid()&&error instanceof NativeApiError&&!error.uncertain){this.pending=undefined;this.requests.delete(key)};throw error}
          if(!valid())return
          this.pending=undefined;this.requests.delete(key);this.job=job;this.cache.set(key,job)
        }
        if(!job)throw new Error('导出任务不可用')
        if(job.diagramId!==target.diagramId||job.revision!==target.revision)throw new Error('导出任务与当前修订不一致')
        if(job.status==='queued'||job.status==='running'){
          this.job=job
          job=await this.bounded(this.client.exportJob(job.id))
          if(!valid())return
          this.job=job;this.cache.set(key,job)
          if(job.status==='queued'||job.status==='running'){
            this.running=false;this.changed({phase:'working',message:job.status==='queued'?'等待导出…':'正在生成图片…',revision:target.revision})
            this.timer=setTimeout(()=>void this.run(),700);return
          }
        }
        if(job.status==='failed')throw new Error(job.error?.message||'导出失败')
        const file=job.files?.[target.format]
        if(!file)throw new Error('导出文件缺失，请重试')
        this.cache.set(this.key(target),job)
        let blob:Blob
        try{blob=await this.bounded(this.client.exportFile(job.id,target.format))}catch(error){if(valid()&&error instanceof NativeApiError&&['EXPORT_ARTIFACT_MISSING','EXPORT_ARTIFACT_CORRUPT','EXPORT_MANIFEST_INVALID'].includes(error.code)){this.cache.delete(this.key(target));this.job=undefined}throw error}
        if(valid())this.download(blob,file.filename)
      }
      if(valid()){this.target=undefined;this.job=undefined;this.changed({phase:'idle',message:''})}
    }catch(error){if(valid())this.changed({phase:'failed',message:error instanceof Error?error.message:String(error),revision:target.revision})}
    finally{if(valid())this.running=false}
  }
}
