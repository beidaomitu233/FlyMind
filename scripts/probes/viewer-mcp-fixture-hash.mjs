// Only the fixed synthetic content used by linux-viewer-cloud-mcp.mjs.
import {createHash} from 'node:crypto'
import {compileDrawio} from '../../lib/src/drawing/engine/drawio/index.js'
import {inspectDrawing} from '../../lib/src/drawing/core/drawing-quality.js'
const content={schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'start',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
const quality=inspectDrawing(content),engine=await compileDrawio(content)
console.log(JSON.stringify({qualityPassed:quality.passed,errors:quality.issues.filter(issue=>issue.severity==='error').map(issue=>issue.code),xmlSHA256:createHash('sha256').update(engine.xml).digest('hex'),xmlBytes:Buffer.byteLength(engine.xml)}))
