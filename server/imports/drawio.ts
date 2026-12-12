import {inflateRawSync} from 'node:zlib'
import {DOMParser,XMLSerializer} from '@xmldom/xmldom'
import {children} from '../../src/drawing/engine/drawio/xml'
import {StoreError} from '../store'

/** Expand draw.io's single-page URI-encoded raw-deflate form before normal validation. */
export function expandDrawio(xml:string):string{
 const invalid=()=>{throw new StoreError('draw.io 压缩页损坏、多页或超过展开预算',422,undefined,'IMPORT_NATIVE_INVALID')}
 if(/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)||/<\?(?!xml\s)[\s\S]*?\?>/i.test(xml))return invalid()
 const errors:string[]=[]
 const doc=new DOMParser({errorHandler:{warning:m=>errors.push(String(m)),error:m=>errors.push(String(m)),fatalError:m=>errors.push(String(m))}}).parseFromString(xml,'application/xml')
 if(errors.length||doc.documentElement?.nodeName!=='mxfile')return xml
 const pages=children(doc.documentElement,'diagram')
 if(pages.length!==1||children(doc.documentElement).length!==1)return xml
 const page=pages[0]
 if(children(page).length)return xml
 const encoded=(page.textContent??'').trim()
 if(!encoded)return xml
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)||encoded.length%4!==0)return invalid()
 try{
  const bytes=Buffer.from(encoded,'base64');if(bytes.toString('base64')!==encoded)return invalid()
  const expanded=inflateRawSync(bytes,{maxOutputLength:4_000_000})
  const escaped=new TextDecoder('utf-8',{fatal:true}).decode(expanded),modelXml=decodeURIComponent(escaped)
  if(Buffer.byteLength(modelXml)>4_000_000||/<!\s*(DOCTYPE|ENTITY)\b/i.test(modelXml)||/<\?(?!xml\s)[\s\S]*?\?>/i.test(modelXml))return invalid()
  const modelErrors:string[]=[],modelDoc=new DOMParser({errorHandler:{warning:m=>modelErrors.push(String(m)),error:m=>modelErrors.push(String(m)),fatalError:m=>modelErrors.push(String(m))}}).parseFromString(modelXml,'application/xml')
  if(modelErrors.length||modelDoc.documentElement?.nodeName!=='mxGraphModel')return invalid()
  while(page.firstChild)page.removeChild(page.firstChild)
  page.appendChild(doc.importNode(modelDoc.documentElement,true));doc.documentElement.setAttribute('compressed','false')
  return new XMLSerializer().serializeToString(doc)
 }catch{return invalid()}
}
