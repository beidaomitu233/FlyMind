// Only fixed enums and bounded counts may cross the diagnostic boundary.
const stages=new Set(['model','font-state','wrapper-install','vendor-start','utf16','xml-encoding','blob-create','blob-register','blob-returned','canvas-callback','canvas-font-proof','canvas-bounds','png-data','png-data-error','canvas-error-callback','canvas-timeout','canvas-vendor-throw','post-state','complete'])
const cleanups=new Set(['not-started','complete','failed'])
const outputErrors=new Set(['none','security','other'])
const wrapperFailures=new Set(['none','utf16','xml-encoding','blob-create','blob-register','other'])
export function sanitizeBlobDiagnostic(value){
 if(!value||typeof value!=='object'||!stages.has(value.stage)||!cleanups.has(value.cleanup)||!outputErrors.has(value.outputError)||!wrapperFailures.has(value.wrapperFailure))return {status:'unavailable'}
 const count=key=>Number.isInteger(value[key])&&value[key]>=0&&value[key]<=1?value[key]:null
 const created=count('created'),revoked=count('revoked'),pending=count('pending')
 if(created===null||revoked===null||pending===null)return {status:'unavailable'}
 return {status:'available',stage:value.stage,cleanup:value.cleanup,outputError:value.outputError,wrapperFailure:value.wrapperFailure,created,revoked,pending}
}
