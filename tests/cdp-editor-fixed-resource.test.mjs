import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createFixedPNGResourceScope,allowEditorRequest} from '../scripts/probes/cdp-editor-fixed-resource.mjs'

test('fixed resource is accepted only for exact GET and while PNG is pending',async()=>{
 const value='data:image/svg+xml;base64,YWJj',hash=createHash('sha256').update(value).digest('hex'),scope=createFixedPNGResourceScope({length:value.length,sha256:hash})
 assert.equal(scope.allows('network',value,'GET'),false)
 let done;const pending=scope.during(()=>new Promise(resolve=>{done=resolve}))
 assert.equal(scope.allows('network',value,'GET'),true);assert.equal(scope.allows('fetch',value,'GET'),true)
 for(const [source,url,method] of [['network',value,'POST'],['other',value,'GET'],['network',value+'x','GET'],['network',value.slice(0,-1)+'A','GET'],['network','file:'+value.slice(5),'GET']])assert.equal(scope.allows(source,url,method),false)
 await assert.rejects(scope.during(()=>{}),/EDITOR_FIXED_RESOURCE_SCOPE/)
 done();await pending;assert.equal(scope.allows('network',value,'GET'),false)
 assert.deepEqual(scope.evidence(),{active:false,networkAccepted:1,fetchAccepted:1});assert.doesNotMatch(JSON.stringify(scope.evidence()),/base64|YWJj/)
 await assert.rejects(scope.during(async()=>{throw Error('cancelled')}),/cancelled/);assert.equal(scope.allows('network',value,'GET'),false)
})
test('oversize exception requires the verified editor frame and exact resource',async()=>{
 const value='data:image/svg+xml;base64,YWJj',sha256=createHash('sha256').update(value).digest('hex'),scope=createFixedPNGResourceScope({length:value.length,sha256}),options={limit:10,origin:'http://127.0.0.1:1234',scope,source:'network',method:'GET',frame:'child',childFrame:'child'}
 assert.equal(allowEditorRequest(value,options),false)
 await scope.during(async()=>{assert.equal(allowEditorRequest(value,options),true);for(const change of [{frame:'other'},{frame:undefined},{childFrame:undefined},{method:'POST'},{source:'other'}])assert.equal(allowEditorRequest(value,{...options,...change}),false);assert.equal(allowEditorRequest(value+'x',options),false)})
 assert.equal(allowEditorRequest('https://external.invalid/',{...options,limit:1024}),false)
})
