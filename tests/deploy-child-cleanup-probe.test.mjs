import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {observeOwnedChild,failureDisposition} from '../scripts/probes/deploy-child-cleanup.mjs'

class FakeChild extends EventEmitter{
 constructor(pid=123){super();this.pid=pid;this.stdout=new PassThrough();this.stderr=new PassThrough();this.signals=[];this.killResult=true}
 kill(signal){this.signals.push(signal);return this.killResult}
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const budget={timeoutMs:15,closeGraceMs:80,maxOutput:10,maySpawnDescendants:false}
test('timeout signals owned child and stays pending until actual close',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,budget);let settled=false;void result.then(()=>{settled=true})
 await wait(30);assert.deepEqual(child.signals,['SIGKILL']);assert.equal(settled,false)
 child.emit('exit',null,'SIGKILL');await wait(3);assert.equal(settled,false)
 child.emit('close',null,'SIGKILL');const state=await result
 assert.equal(state.ok,false);assert.equal(state.reason,'timeout');assert.equal(state.closeObserved,true);assert.equal(state.cleanupUncertain,false)
})
test('no close within grace preserves lock and stage; late close cannot change decision',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,{...budget,closeGraceMs:20})
 const state=await result;assert.equal(state.reason,'timeout');assert.equal(state.cleanupUncertain,true);assert.equal(state.retainLock,true);assert.equal(state.retainStage,true);assert.equal(state.allowRollback,false)
 child.emit('close',null,'SIGKILL');assert.equal((await result).cleanupUncertain,true)
})
test('output overflow fails even if child later reports successful close',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,{...budget,timeoutMs:100})
 child.stdout.write('01234567890');child.emit('close',0,null)
 const state=await result;assert.equal(state.reason,'output-limit');assert.equal(state.ok,false);assert.equal(state.closeObserved,true);assert.deepEqual(child.signals,['SIGKILL'])
})
test('do not signal a reaped PID while waiting for pipes to close',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,budget)
 child.emit('exit',0,null);await wait(25);assert.deepEqual(child.signals,[]);child.emit('close',0,null)
 const state=await result;assert.equal(state.ok,false);assert.equal(state.reason,'timeout');assert.equal(state.closeObserved,true)
})
test('spawn error without PID and unconfirmed child error are distinct',async()=>{
 const absent=new FakeChild(undefined);absent.pid=undefined;const a=observeOwnedChild(absent,budget);absent.emit('error',Error('spawn failed'))
 assert.deepEqual({reason:(await a).reason,uncertain:(await a).cleanupUncertain}, {reason:'spawn-failed',uncertain:false})
 const live=new FakeChild(),b=observeOwnedChild(live,{...budget,closeGraceMs:20});live.killResult=false;live.emit('error',Error('child error'))
 assert.equal((await b).cleanupUncertain,true);assert.deepEqual(live.signals,['SIGKILL'])
})
test('systemd-like external action remains uncertain after timed-out CLI close',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,{...budget,externalAction:true})
 await wait(25);child.emit('close',null,'SIGKILL');const state=await result
 assert.equal(state.closeObserved,true);assert.equal(state.cleanupUncertain,false);assert.equal(state.externalUncertain,true);assert.equal(state.retainLock,true);assert.equal(state.retainStage,true);assert.equal(state.allowRollback,false)
})
test('ordinary success and nonzero exit do not masquerade as each other',async()=>{
 const yes=new FakeChild(),a=observeOwnedChild(yes,budget);yes.emit('close',0,null);assert.equal((await a).ok,true)
 const no=new FakeChild(),b=observeOwnedChild(no,budget);no.emit('close',4,null);assert.equal((await b).ok,false);assert.equal((await b).reason,'child-failed')
})
test('direct close cannot prove unknown descendants have stopped',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,{...budget,maySpawnDescendants:true})
 await wait(25);child.emit('close',null,'SIGKILL');const state=await result
 assert.equal(state.closeObserved,true);assert.equal(state.cleanupUncertain,false);assert.equal(state.descendantsUncertain,true);assert.equal(state.retainLock,true)
})
test('failure receipt and current lock ownership are both required before cleanup',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,budget);child.emit('close',3,null);const failure=await result
 for(const facts of [{ownerConfirmed:false,receiptPersisted:true},{ownerConfirmed:true,receiptPersisted:false},{ownerConfirmed:false,receiptPersisted:false}]){
  const state=failureDisposition(failure,facts);assert.equal(state.receiptMustStateFailure,true);assert.equal(state.retainLock,true);assert.equal(state.retainStage,true);assert.equal(state.allowRollback,false)
 }
 assert.deepEqual(failureDisposition(failure,{ownerConfirmed:true,receiptPersisted:true}),{receiptMustStateFailure:true,retainLock:false,retainStage:false,allowRollback:true,reason:'child-failed'})
})
test('confirmed owner and saved receipt cannot override an uncertain cleanup',async()=>{
 const child=new FakeChild(),result=observeOwnedChild(child,{...budget,closeGraceMs:20}),failure=await result
 const state=failureDisposition(failure,{ownerConfirmed:true,receiptPersisted:true});assert.equal(state.retainLock,true);assert.equal(state.retainStage,true);assert.equal(state.allowRollback,false)
})
