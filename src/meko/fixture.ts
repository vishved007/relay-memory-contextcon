import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {ensure,Fault,json,sha,tokens,validateRun,type Data} from '../core.ts'
import type {MemoryBackend} from './backend.ts'

// This is a file-backed rehearsal store. It does not satisfy the Meko requirement.
type Store={docs:Data, artifacts:Data, conversations:Data, memories:Data[]}
const terms=(s:string)=>new Set(tokens(s.toLowerCase()).filter(x=>x.length>=2))
export function rank(query:string, candidates:Data[], limit:number) {
  const q=terms(query)
  const exact=query.match(/RM\[[a-z0-9-]+\/[A-Z]\d{2}\]/)?.[0]
  return candidates.map(c=>{
    const t=terms(c.text)
    const common=[...q].filter(w=>t.has(w)).length
    return {...c,score:exact&&c.text.startsWith(exact)?1:+(common/Math.sqrt(Math.max(t.size,1)*Math.max(q.size,1))).toFixed(6)}
  }).filter(c=>c.score>0).sort((a,b)=>b.score-a.score).slice(0,limit)
}
export class Fixture implements MemoryBackend {
  readonly mode='fixture'
  readonly datapack:string
  file:string
  constructor(root:string,run:string) {
    this.datapack=validateRun(run)
    this.file=join(root,'.relay',run+'.json')
  }
  async call(name:string,a:Data) {
    ensure(a.datapack_id===this.datapack,'Datapack mismatch.')
    const db:Store=existsSync(this.file)?json(readFileSync(this.file,'utf8')):
      {docs:{},artifacts:{},conversations:{},memories:[]}
    const save=(value:any)=>{
      mkdirSync(dirname(this.file),{recursive:true})
      const tmp=this.file+'.'+process.pid+'.tmp'
      writeFileSync(tmp,JSON.stringify(db),{mode:0o600})
      renameSync(tmp,this.file)
      return value
    }
    const mem=db.memories.filter(m=>!m.promoted)
    const kb=[...Object.values(db.docs).flatMap(d=>d.text.split(/\n\n+/).map((text:string)=>({text,source:'knowledge_base'}))),
      ...db.memories.filter(m=>m.promoted).map(m=>({...m,source:'knowledge_base'}))]
    const conversations=Object.values(db.conversations).flatMap(x=>x.turns.map((t:Data)=>({text:t.output,source:'conversation'})))
    switch(name){
      case 'context_search': {
        const all=rank(a.query,[...mem,...kb,...conversations],a.limit)
        return {results:all}
      }
      case 'memory_search': return {results:rank(a.query,mem,a.limit)}
      case 'knowledgebase_search': return {results:rank(a.query,kb,a.limit)}
      case 'memory_get_all':return {memories:mem.slice().reverse().slice((a.page-1)*a.page_size,a.page*a.page_size),
        total_pages:Math.ceil(mem.length/a.page_size)}
      case 'conversation_create': {
        const id='thread-'+a.session_id
        db.conversations[id]??={role:a.agent_id,turns:[]}
        return save({conversation_id:id})
      }
      case 'conversation_add_message': {
        const c=db.conversations[a.conversation_id]
        ensure(c?.role===a.agent_id,'Conversation owner mismatch.')
        c.turns.push({input:a.input,output:a.output})
        return save({saved:true})
      }
      case 'memory_add': {
        const id='mem-'+(db.memories.length+1)
        db.memories.push({id,text:a.text,source:'memory',promoted:false})
        return save({id})
      }
      case 'memory_promote': {
        const row=mem.find(m=>m.id===a.memory_ids[0])
        ensure(row,'Unknown private memory.')
        row.promoted=true
        return save({inserted_ids:[row.id],not_found_ids:[]})
      }
      case 'knowledgebase_upload_document': {
        const bytes=Buffer.from(a.content_head_base64,'base64')
        ensure(bytes.length===a.size&&sha(bytes)===a.content_hash,'Rehearsal documents must fit in 3072 bytes.')
        db.docs[a.content_hash]={name:a.filename,text:bytes.toString()}
        return save({key:a.content_hash,already_uploaded:true})
      }
      case 'knowledgebase_document_status': return {state:db.docs[a.document_key]?'completed':'failed'}
      case 'artifact_put': {
        const hash=sha(Buffer.from(a.content_base64,'base64'))
        db.artifacts[hash]={filename:a.filename,content_base64:a.content_base64}
        return save({content_hash:hash})
      }
      case 'artifact_get': {
        const result=db.artifacts[a.content_hash]
        ensure(result,'Missing artifact in rehearsal store.')
        return result
      }
      default: throw new Fault('Unsupported rehearsal tool.')
    }
  }
}
