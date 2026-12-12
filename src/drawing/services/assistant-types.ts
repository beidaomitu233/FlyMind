import type {DiagramContent,DiagramKind} from '../core/model'
import type {DiagramOperation} from '../core/operations'
export interface AssistantPreviewInput {prompt:string;kind:DiagramKind;id?:string;expectedRevision?:number;selection?:string[];history?:string[]}
export interface AssistantPreview {content:DiagramContent;operations?:DiagramOperation[];summary:string;xml:string}
