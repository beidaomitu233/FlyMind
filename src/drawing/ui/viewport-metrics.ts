import type {HostPhase} from '../engine/drawio-host/controller'

export const VIEWPORT_OPEN_METRIC_EVENT='flymind:viewport-open-metric'

/** Privacy-safe timing metadata for the local performance harness.
 * Never include XML, titles, user identifiers or diagram content here. */
export interface ViewportOpenMetric {
  name:'prepare-start'|'prepare-cancelled'|'prepare-timeout'|'host-phase'|'host-ready'|'host-error'|'activate'|'warm-spare'|'initial-warmup'|'initial-warmup-spare'
  sessionKey:string
  engineKey?:string
  phase?:HostPhase
  reused?:boolean
  warm?:boolean
  /** A still-booting warm engine adopted this target as its first document. */
  adopted?:boolean
  slots?:number
  at:number
}

export function emitViewportOpenMetric(metric:Omit<ViewportOpenMetric,'at'>){
  if(typeof window==='undefined'||typeof performance==='undefined')return
  try{
    window.dispatchEvent(new CustomEvent<ViewportOpenMetric>(VIEWPORT_OPEN_METRIC_EVENT,{detail:{...metric,at:performance.now()}}))
  }catch{/* Measurement must never alter editor behavior. */}
}
