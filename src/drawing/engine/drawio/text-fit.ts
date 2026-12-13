import {textUnits} from './template'
/** Shared visible-text budget for compile allocation and the read-only machine
 * gate. The fixed runtime font (Noto Sans CJK SC) has hhea vertical metrics
 * (1160+288)/1000 = 1.448, so one rendered text line needs ~1.45em; using a
 * smaller factor under-allocates multi-line labels and clips them visually. */
export const TEXT_LINE_RATIO=1.45
/** whiteSpace=wrap semantics: hard breaks at '\n', then greedy width wrapping
 * with the same textUnits model compile uses (CJK=1, ASCII=0.55). */
export function wrappedLineCount(text:string,font:number,availableWidth:number){
 if(!text)return 0
 return text.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(textUnits(line)*font/Math.max(font,availableWidth))),0)
}
/** Height the fixed font needs to render the whole text block (no padding). */
export function textBlockHeight(text:string,font:number,availableWidth:number){
 return Math.ceil(wrappedLineCount(text,font,availableWidth)*font*TEXT_LINE_RATIO)
}
/** Width of the widest hard line before any wrapping, for overflow detection. */
export function widestLineWidth(text:string,font:number){
 return Math.max(0,...text.split('\n').map(line=>textUnits(line)*font))
}
