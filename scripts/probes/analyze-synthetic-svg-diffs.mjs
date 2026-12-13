// Offline, fixed synthetic artifact analysis. Outputs counts and numeric delta
// frequencies only; never outputs text, IDs, CSS values, paths or raw SVG.
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {DOMParser} from '@xmldom/xmldom'

const sha=value=>createHash('sha256').update(value).digest('hex')
const parse=value=>{let error=false;const document=new DOMParser({errorHandler:{warning:()=>{error=true},error:()=>{error=true},fatalError:()=>{error=true}}}).parseFromString(value,'application/xml');if(error||document.documentElement?.localName!=='svg')throw Error('SYNTHETIC_SVG_INVALID');return document.documentElement}
const childNodes=node=>Array.from({length:node.childNodes.length},(_,i)=>node.childNodes.item(i)).filter(node=>[1,3,4].includes(node.nodeType))
const numeric=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const add=(target,key,value)=>{const group=target[key]??={},rounded=Math.round(value*1000000)/1000000;group[rounded]=(group[rounded]??0)+1}
function pathTokens(value){
 const pattern=/[MLQZ]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g,tokens=value.match(pattern)??[]
 if(value.replace(pattern,'').replace(/[\s,]/g,'')||!tokens.length)return
 let current,position=0;const result=[]
 for(const token of tokens){if(/^[MLQZ]$/.test(token)){if(current&&position%2) return;current=token;position=0;result.push({command:token});continue}if(!current||current==='Z'||!Number.isFinite(Number(token)))return;result.push({axis:position++%2?'y':'x',value:Number(token)})}
 if(position%2)return
 return result
}
function styles(value){const map=new Map();for(const part of value.split(';')){if(!part.trim())continue;const index=part.indexOf(':');if(index<1||/[()"']/.test(part))return;const key=part.slice(0,index).trim().toLowerCase();if(!/^[a-z-]+$/.test(key)||map.has(key))return;map.set(key,part.slice(index+1).trim())}return map}
export function analyzeSyntheticSVG(reference,candidate){
 if(typeof reference!=='string'||typeof candidate!=='string'||Buffer.byteLength(reference)>1024*1024||Buffer.byteLength(candidate)>1024*1024)throw Error('SYNTHETIC_SVG_INVALID')
 const a=parse(reference),b=parse(candidate),stack=[[a,b]],numericDeltas={},pathDeltas={},styleChanges={},summary={nodesCompared:0,nodeKindMismatch:0,nodeMissing:0,textMismatch:0,pathCompared:0,pathComparable:0,pathUncomparable:0,pathCommandMismatch:0,styleCompared:0,styleUncomparable:0},texts={foreignObject:{reference:[],candidate:[]},text:{reference:[],candidate:[]}}
 while(stack.length){const [left,right]=stack.pop();if(++summary.nodesCompared>150000)throw Error('SYNTHETIC_SVG_LIMIT')
  if(!left||!right){summary.nodeMissing++;continue}if(left.nodeType!==right.nodeType||left.nodeType===1&&left.nodeName!==right.nodeName){summary.nodeKindMismatch++;continue}
  if(left.nodeType!==1){if(left.nodeValue!==right.nodeValue)summary.textMismatch++;continue}
  const tag=left.nodeName
  if(tag==='foreignObject'||tag==='text'){texts[tag].reference.push(left.textContent??'');texts[tag].candidate.push(right.textContent??'')}
  for(const key of ['x','y']){const x=left.getAttribute(key),y=right.getAttribute(key);if(x!==y&&x!=null&&y!=null&&numeric.test(x)&&numeric.test(y)&&Number.isFinite(Number(x))&&Number.isFinite(Number(y)))add(numericDeltas,tag+'.'+key,Number(y)-Number(x))}
  if(tag==='path'&&left.getAttribute('d')!==right.getAttribute('d')){summary.pathCompared++;const x=pathTokens(left.getAttribute('d')??''),y=pathTokens(right.getAttribute('d')??'');if(!x||!y||x.length!==y.length){summary.pathUncomparable++}else if(x.some((v,i)=>v.command!==y[i].command||v.axis!==y[i].axis)){summary.pathCommandMismatch++}else{summary.pathComparable++;for(let i=0;i<x.length;i++)if(x[i].axis)add(pathDeltas,x[i].axis,y[i].value-x[i].value)}}
  if(tag==='div'&&left.getAttribute('style')!==right.getAttribute('style')){summary.styleCompared++;const x=styles(left.getAttribute('style')??''),y=styles(right.getAttribute('style')??'');if(!x||!y)summary.styleUncomparable++;else for(const key of new Set([...x.keys(),...y.keys()]))if(x.get(key)!==y.get(key))styleChanges[key]=(styleChanges[key]??0)+1}
  const x=childNodes(left),y=childNodes(right);for(let i=Math.max(x.length,y.length)-1;i>=0;i--)stack.push([x[i],y[i]])
 }
 const textSummary=Object.fromEntries(Object.entries(texts).map(([key,{reference:x,candidate:y}])=>[key,{paired:x.length,cellsEqual:x.filter((value,i)=>value===y[i]).length,cellsDifferent:x.filter((value,i)=>value!==y[i]).length}]))
 return {summary,numericDeltas,pathDeltas,styleChanges,textSummary,note:'fixed synthetic sample; positional pairing can cascade; numeric signs are candidate minus reference'}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==2)throw Error('SYNTHETIC_SVG_NO_ARGUMENTS')
 const reference=await readFile('output/u40/final-current-before/technical.native.svg','utf8'),candidate=await readFile('output/u40-memory/synthetic-editor-svg-capture-1/technical-viewer.svg','utf8')
 if(Buffer.byteLength(reference)!==88194||sha(reference)!=='c90477bb67273535aae5eccd7b48e516c29cbd14e87eec792aa9321bc27f9da1'||Buffer.byteLength(candidate)!==87639||sha(candidate)!=='06fcad75975c2943d67821db3b9ccb9b631a02c35216ae15551533b0f5932b29')throw Error('SYNTHETIC_SVG_SHA_MISMATCH')
 console.log(JSON.stringify(analyzeSyntheticSVG(reference,candidate)))
}
