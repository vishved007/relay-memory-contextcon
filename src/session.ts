import {chooseFix} from './local-model.ts'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {emptyLedger, ensure,iso,json,ms,sha,tokens,PROJECT,append,validateTrace,validateLedger,record,
  type Role,type Data,type Ledger,type Turn,type Trace,type Call} from './core.ts'
import {hits,identifier,label,tag,type Hit,type MemoryBackend} from './meko/backend.ts'
import {assertSanitized,clean} from './redact.ts'

const read=['conversation_list','context_search','memory_search','memory_get_all','knowledgebase_search','artifact_get']
const chat=['conversation_create','conversation_add_message','memory_add','artifact_put']
const policy:Record<Role,string[]>={
  intake:[...read,...chat,'knowledgebase_upload_document','knowledgebase_document_status','document_post'],
  builder:[...read,...chat,'memory_promote','model_select'],
  reviewer:[...read,...chat,'memory_promote'],
  human:[...read,...chat,'memory_promote'],
  auditor:read
}
const writes:Record<Role,string[]>={
  intake:['handoff_packet','fact','open_question','standard'],
  builder:['decision','dead_end','fact'],reviewer:['decision','contradiction_flag','standard','verified_fix'],
  human:[],auditor:[]
}
export const prompts:Record<Role,string>={
  intake:'Validate impact, evidence and rollback before sharing. Separate observed facts from hypotheses.',
  builder:'Choose the smallest safe correction. Cite the governing contract and retry rule. Preserve the rejected alternative.',
  reviewer:'Reconstruct the last committed state. Replay the prefix, check the remaining deliveries and sign only on agreement.',
  human:'Approve only the displayed verified memory for collective visibility.',
  auditor:'Explain from stored traces only. Do not change the handoff.'
}
export function asMemory(r:Trace) {
  return [label(r.handoff_id,r.id),r.kind,r.title,r.body,r.choice,r.reason,
    r.alternatives?.length?'Alternative: '+r.alternatives.join(' / '):'',r.evidence_links.join(' ')].filter(Boolean).join(' · ')
}
export function mayPromote(l:Ledger,role:Role,id:string) {
  const r=record(l,id)
  if(l.promotions.some(p=>p.id===id)||l.records.some(x=>x.supersedes===id)||r.confidence!=='verified')return false
  if(r.kind==='verified_fix')return (role==='reviewer'||role==='human') && l.phase==='approved' &&
    !!l.checks?.passed && r.agent_role==='reviewer'
  return r.kind==='fact' && (role==='builder'||role==='human') &&
    l.records.some(x=>x.kind==='decision'&&x.agent_role==='builder'&&x.evidence_links.includes(id))
}
type Draft=Pick<Trace,'id'|'title'|'body'|'kind'|'evidence_links'|'confidence'> &
  Partial<Pick<Trace,'choice'|'alternatives'|'reason'|'supersedes'|'input'|'rule'>>

export class Session {
  store:MemoryBackend
  ledger:Ledger
  turn:Turn
  start=performance.now()
  head:string|null=null
  // Binding a live thread for reads never authorizes a turn or a commit.
  #binding?:Promise<string|undefined>
  #thread?:string
  #privateRows=new Map<string,string>()
  observe:(op:Call)=>void
  constructor(store:MemoryBackend,run:string,role:Role,observe:(op:Call)=>void=()=>{}){
    this.store=store
    this.ledger=emptyLedger(run,store.mode)
    this.turn={role,session:randomUUID(),at:iso(),input:'',output:'',calls:[],duration_ms:0,input_tokens:0,output_tokens:0}
    this.observe=observe
  }
  async #bind():Promise<void>{
    const runs=this.store.conversations
    if(!runs||this.#thread)return
    this.#binding??=runs.resolve(this.ledger.run,this.turn.role,
      (tool,fields)=>this.#op(tool,this.ledger.run,fields))
    this.#thread=await this.#binding
  }
  async #op(name:string,detail:string,args:Data,post?:()=>Promise<any>):Promise<any>{
    const t=this.turn
    ensure(policy[t.role].includes(name),'Role cannot use that tool.')
    const routing=name==='conversation_create'||name==='conversation_list'
    if(!post&&!routing&&this.store.conversations)await this.#bind()
    const entry:Call={tool:name,detail,ms:0,ok:false}
    t.calls.push(entry)
    const start=performance.now()
    try {
      const payload:Data={datapack_id:this.store.datapack,...args}
      if(this.store.conversations&&(routing||name==='conversation_add_message'))payload.agent_id=PROJECT
      else if(!name.startsWith('knowledgebase_')||name==='knowledgebase_search')payload.agent_id='relay-'+t.role
      const id=this.#thread??t.conversation
      if(!routing&&id)payload.conversation_id=id
      const result=post?await post():await this.store.call(name,payload)
      if(name.endsWith('_search'))entry.hits=hits(result).map(h=>tag(h.text,this.ledger.run)||
        h.text.match(/\[MX-[CR]\d\]/)?.[0]||h.source)
      entry.ok=true
      return result
    } finally {entry.ms=ms(start); this.observe({...entry})}
  }
  async search(name:'memory_search'|'context_search'|'knowledgebase_search',query:string,limit=6):Promise<Hit[]>{
    assertSanitized(query)
    const res=await this.#op(name,query,{query,limit})
    return hits(res,name==='knowledgebase_search'?'knowledge_base':'memory').map(h=>({
      ...h,text:clean(h.text,this.ledger.redactions)
    }))
  }
  async corroborate(slice:string) {
    ensure(this.store.mode!=='fixture','Optional model calls are disabled offline.')
    return this.#op('model_select','loopback · bounded fix selection',{},()=>chooseFix(slice))
  }
  async begin(input:string) {
    const t=this.turn
    ensure(policy[t.role].includes('conversation_add_message'),'Role cannot start a conversation.')
    ensure(!t.conversation,'Session already started.')
    t.input=prompts[t.role]+'\n'+input
    assertSanitized(t.input)
    t.input_tokens=tokens(t.input).length
    if(this.store.conversations){
      await this.#bind()
      ensure(this.#thread,'Missing run conversation.')
      t.conversation=this.#thread
    }else{
      const created=await this.#op('conversation_create',t.role,{session_id:t.session,title:'Relay '+this.ledger.run+' '+t.role})
      t.conversation=identifier(created,'conversation')
    }
  }
  async finish(output:string) {
    ensure(this.turn.conversation,'No active conversation.')
    assertSanitized(output)
    const t=this.turn
    t.output=output
    t.output_tokens=tokens(output).length
    // Meko validates the metadata field as a string within the JSON-RPC arguments.
    await this.#op('conversation_add_message',t.role,{input:t.input,output:t.output,seed:t.session,
      ...(this.store.conversations?{metadata:JSON.stringify({agent_role:t.role,session_id:t.session})}:{})})
    t.duration_ms=ms(this.start)
    // Freeze business operations before the three storage steps and head recheck.
    this.ledger.turns.push(structuredClone(t))
    await this.commit()
  }
  async add(d:Draft){
    const l=this.ledger,t=this.turn
    ensure(t.conversation && writes[t.role].includes(d.kind),'Record outside role policy.')
    const r:Trace={supersedes:null,...d,session_id:t.session,project_id:PROJECT,agent_role:t.role,handoff_id:l.run,created_at:iso()}
    validateTrace(r)
    assertSanitized(r)
    append(l,r)
    // Use the same text-only write as the checkpoint. The ledger holds the
    // complete trace, including arrays and nulls that need no MCP encoding.
    const reply=await this.#op('memory_add',r.id+' · '+r.kind,{text:asMemory(r)})
    const mid=identifier(reply,'memory')
    ensure(!Object.values(l.ids).includes(mid),'Unexpected repeated memory ID.')
    l.ids[r.id]=mid
    return r
  }
  verifyPrivate(id:string) {
    const l=this.ledger
    ensure(this.#privateRows.get(l.ids[id])===asMemory(record(l,id)),
      'Private memory has changed or is missing. Do not promote.')
  }
  async promote(id:string,reason:string,confirmedId?:string){
    const l=this.ledger,role=this.turn.role
    ensure(this.turn.conversation&&mayPromote(l,role,id),'Promotion refused. Check record, verification and sign-off.')
    const mid=l.ids[id]
    ensure(mid&&(this.store.mode==='fixture'||(role==='human'&&confirmedId===mid)),'Confirm the previewed memory ID before a one-way promotion.')
    if(role==='human')this.verifyPrivate(id)
    const result=await this.#op('memory_promote',id,{memory_ids:[mid]})
    ensure([...(result.inserted_ids??[]),...(result.updated_ids??[])].includes(mid)&&
      !result.not_found_ids?.length,'Promotion not confirmed. Check the private memory before continuing.')
    l.promotions.push({id,approver:role,session:this.turn.session,reason,at:iso()})
  }
  async document(name:string,text:string){
    assertSanitized(text)
    const buf=Buffer.from(text)
    const u=await this.#op('knowledgebase_upload_document',name,{filename:name,size:buf.length,content_hash:sha(buf),
      content_head_base64:buf.subarray(0,3072).toString('base64')})
    if(!u.already_uploaded){
      ensure(this.store.upload,'Missing upload handler.')
      await this.#op('document_post',name,{},()=>this.store.upload!(u,name,buf))
    }
    if(u.already_uploaded&&!u.key&&!u.document_key)return
    const key=u.key??u.document_key
    ensure(key,'No knowledge document key.')
    for(let n=0;n<16;n++){
      const status=await this.#op('knowledgebase_document_status',name,{document_key:key})
      if(status.state==='completed')return
      ensure(['awaiting_upload','indexing'].includes(status.state),'Document indexing failed.')
      await wait(1000)
    }
    ensure(false,'Document still indexing. Check status before continuing.')
  }
  async put(name:string,item:unknown){
    assertSanitized(item)
    const bytes=Buffer.from(JSON.stringify(item))
    ensure(bytes.length<950000,'Demo artifact exceeds inline limit.')
    const result=await this.#op('artifact_put',name,{filename:name,content_base64:bytes.toString('base64'),content_type:'application/json'})
    ensure(result.content_hash===sha(bytes),'Artifact write hash mismatch.')
    return result.content_hash as string
  }
  async get<T>(hash:string,detail:string):Promise<T>{
    ensure(/^[a-f0-9]{64}$/.test(hash),'Invalid artifact reference.')
    const r=await this.#op('artifact_get',detail,{content_hash:hash})
    ensure(typeof r.content_base64==='string','Expected inline artifact.')
    const bytes=Buffer.from(r.content_base64,'base64')
    ensure(sha(bytes)===hash,'Artifact integrity check failed.')
    const data=json(bytes.toString())
    assertSanitized(data)
    return data
  }
  // Never choose a head solely from ranked search. An older hit could rank higher.
  async latest() {
    const marker='RELAYHEAD['+this.ledger.run+'] '
    await this.search('memory_search',marker+'checkpoint',5)
    const found=new Map<number,string>()
    this.#privateRows.clear()
    let listed=0
    for(let page=1;page<=100;page++){
      const v=await this.#op('memory_get_all','head page '+page,{page,page_size:100})
      const rows=v.memories??v.results??v
      ensure(Array.isArray(rows),'Unknown memory listing format.')
      ensure(v.page==null||v.page===page,'Unexpected memory listing page.')
      listed+=rows.length
      for(const row of rows){
        const text=row.text??row.memory??row.content??row.data
        ensure(typeof text==='string','Cannot read a private memory row.')
        this.#privateRows.set(row.id??row.memory_id,text)
        if(!text.startsWith(marker))continue
        const m=text.slice(marker.length).match(/^checkpoint (\d+) ([a-f0-9]{64})$/)
        ensure(m,'Corrupt head marker.')
        const rev=Number(m[1])
        ensure(!found.has(rev)||found.get(rev)===m[2],'Checkpoint conflict. Use a single writer.')
        found.set(rev,m[2])
      }
      if(v.total_pages!=null?page>=v.total_pages:rows.length<100){
        ensure(v.total==null||listed>=v.total,'Incomplete memory listing. Check support for paging.')
        if(!found.size)return null
        const rev=Math.max(...found.keys())
        ensure(rev===found.size,'Checkpoint revision gap.')
        return {rev,hash:found.get(rev)!}
      }
    }
    ensure(false,'Too many memory pages to establish a safe head.')
  }
  async restore(){
    const head=await this.latest()
    ensure(head,'No checkpoint for this run. Start with intake.')
    const recovered=await this.get<Ledger>(head.hash,'ledger v'+head.rev)
    validateLedger(recovered,this.ledger.run,this.store.mode)
    ensure(recovered.rev===head.rev,'Checkpoint version mismatch.')
    if(this.store.conversations){
      const id=identifier({conversation_id:recovered.turns[0]?.conversation},'conversation')
      ensure((!this.#thread||this.#thread===id)&&recovered.turns.every(t=>t.conversation===id),
        'Run conversation differs from the checkpoint.')
      this.#thread=id
    }
    this.head=head.hash
    this.ledger=recovered
    return recovered
  }
  async commit(){
    const l=this.ledger
    ensure(this.turn.conversation,'A read-only session cannot commit.')
    const current=await this.latest()
    ensure((current?.hash??null)===this.head,'Head changed. Stop and reconcile before retrying.')
    l.rev++
    l.previous=this.head
    validateLedger(l,l.run,this.store.mode)
    const hash=await this.put(l.run+'-ledger-v'+l.rev+'.json',l)
    const text='RELAYHEAD['+l.run+'] checkpoint '+l.rev+' '+hash
    await this.#op('memory_add','checkpoint v'+l.rev,{text})
    this.head=hash
  }
}
