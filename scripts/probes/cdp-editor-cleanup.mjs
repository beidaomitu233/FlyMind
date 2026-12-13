// Only called with a previously verified, dedicated browser process group.
// A failed identity check must never send a signal.
export function assertOwnedEditorGroup(identity,self,members){
 if(!identity||identity.pid<=1||self.pgrp===identity.pid||!members.length)throw Error('BROWSER_GROUP_UNVERIFIED')
 for(const row of members)if(row.pgrp!==identity.pid||row.pid===identity.pid&&(row.ppid!==self.pid||row.startTicks!==identity.startTicks))throw Error('BROWSER_GROUP_UNVERIFIED')
}
export async function shutdownOwnedEditor({graceful,waitClosed,confirmEmpty,signalOwned}){
 let gracefulAttempted=false,termSent=false,killSent=false
 try{gracefulAttempted=true;await graceful()}catch{/* Closed CDP transport: use the owned group. */}
 await waitClosed(500)
 try{await confirmEmpty(200);return {gracefulAttempted,termSent,killSent}}catch{}
 await signalOwned('SIGTERM');termSent=true;await waitClosed(1500)
 try{await confirmEmpty(200);return {gracefulAttempted,termSent,killSent}}catch{}
 await signalOwned('SIGKILL');killSent=true;await waitClosed(3000)
 await confirmEmpty(3000)
 return {gracefulAttempted,termSent,killSent}
}
