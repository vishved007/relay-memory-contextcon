import {ensure, Fault, type Mode, type Data} from '../core.ts'
import type {RunConversations} from './conversations.ts'

export const tools=['context_search','knowledgebase_search','knowledgebase_upload_document',
  'knowledgebase_document_status','conversation_create','conversation_add_message','memory_add',
  'memory_search','memory_get_all','memory_promote','artifact_put','artifact_get'] as const
export interface MemoryBackend {
  readonly mode: Mode
  readonly datapack:string
  readonly conversations?:Pick<RunConversations,'resolve'>
  call(name:string,args:Data):Promise<any>
  upload?(instruction:Data,filename:string,bytes:Buffer):Promise<void>
}
export type Hit={text:string, score:number|null, source:string}
export function hits(reply:any,source='memory'):Hit[] {
  const output:Hit[]=[]
  function collect(x:any,channel:string) {
    if(Array.isArray(x)) {for(const y of x)collect(y,channel);return}
    if(typeof x==='string') {output.push({text:x,score:null,source:channel});return}
    if(!x||typeof x!=='object')return
    if(x.error||x.status==='error'||x.status==='failed'||x.ok===false) throw new Fault('Search source failed. Inspect Meko source status.')
    const text=[x.text,x.content,x.chunk_text,x.chunk,x.memory,x.document,x.snippet,x.page_content,x.output]
      .find(v=>typeof v==='string')
    if(text) {output.push({text,score:Number.isFinite(x.score)?x.score:null,
      source:['memory','knowledge_base','conversation'].includes(x.source)?x.source:channel}); return}
    for(const k of ['memory','knowledge_base','conversation','results','matches','hits','items','memories','chunks','documents','data','conversations','messages']) {
      if(x[k]!=null)collect(x[k],['knowledge_base','memory','conversation'].includes(k)?k:channel)
    }
  }
  collect(reply,source)
  return output
}
export function identifier(v:any,kind:'conversation'|'memory'):string {
  const x=v?.[kind+'_id']??v?.id??v?.[kind]?.id??v?.results?.[0]?.id??v?.memories?.[0]?.id??v?.[0]?.id
  ensure(typeof x==='string'&&/^[\w.:-]{1,128}$/.test(x),'Missing '+kind+' ID in MCP response.')
  return x
}
export const label=(run:string,id:string)=>'RM['+run+'/'+id+']'
export function tag(text:string,run:string) {
  const prefix=label(run,'').slice(0,-1)
  const pos=text.indexOf(prefix)
  return pos<0?'':text.slice(pos+prefix.length).match(/^([A-Z]\d{2})\]/)?.[1]??''
}
