import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assertOwnedEditorGroup,shutdownOwnedEditor} from '../scripts/probes/cdp-editor-cleanup.mjs'

test('cleanup signals only after graceful close fails and waits for empty process tree',async()=>{
 for(const mode of ['graceful','term','kill']){
  let closed=mode==='graceful';const signals=[]
  const result=await shutdownOwnedEditor({graceful:async()=>{if(mode!=='graceful')throw Error('closed transport')},waitClosed:async()=>{},confirmEmpty:async()=>{if(!closed)throw Error('browser still running')},signalOwned:async signal=>{signals.push(signal);if(mode==='term'&&signal==='SIGTERM'||mode==='kill'&&signal==='SIGKILL')closed=true}})
  assert.deepEqual(signals,mode==='graceful'?[]:mode==='term'?['SIGTERM']:['SIGTERM','SIGKILL']);assert.equal(result.killSent,mode==='kill')
 }
 await assert.rejects(shutdownOwnedEditor({graceful:async()=>{},waitClosed:async()=>{},confirmEmpty:async()=>{throw Error('not empty')},signalOwned:async()=>{throw Error('identity unverified')}}),/identity unverified/)
})
test('group proof rejects outside members, PID reuse and self-group before signalling',()=>{
 const identity={pid:20,startTicks:50},self={pid:7,pgrp:1},root={pid:20,ppid:7,pgrp:20,startTicks:50},child={pid:21,ppid:20,pgrp:20,startTicks:51}
 assert.doesNotThrow(()=>assertOwnedEditorGroup(identity,self,[root,child]))
 for(const [owner,worker,members] of [[identity,self,[]],[identity,{...self,pgrp:20},[root]],[identity,self,[root,{...child,pgrp:21}]],[identity,self,[{...root,startTicks:51}]],[identity,self,[{...root,ppid:1}]]])assert.throws(()=>assertOwnedEditorGroup(owner,worker,members),/BROWSER_GROUP_UNVERIFIED/)
})
