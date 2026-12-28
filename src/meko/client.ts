import {randomUUID} from 'node:crypto'
import {ensure,Fault,json,type Data} from '../core.ts'
import {tools,type MemoryBackend} from './backend.ts'
import {RunConversations} from './conversations.ts'
import {datapackPage,resultShape,toolFault,unpack} from './results.ts'
export {unpack}

export const endpoints={cloud:'https://mcp.mekodata.ai/mcp',local:'http://127.0.0.1:7777/mcp'}
export type Transport=(url:string,init:RequestInit)=>Promise<Response>
type Schema={properties?:Data,required?:string[]}
const allowed=[...tools,'conversation_list','datapack_list','datapack_search']
const MAX=4_000_000
const supported=['2025-11-25','2025-06-18','2025-03-26']

// Read until the matching event, even when the stream stays open for other messages.
async function readRPC(response:Response,id:number) {
  const reader=response.body?.getReader()
  ensure(reader,'Empty MCP reply.')
  const sse=response.headers.get('content-type')?.includes('text/event-stream')
  const decoder=new TextDecoder()
  let body='',size=0
  try {
    for(;;){
      const {done,value}=await reader.read()
      size+=value?.length??0
      ensure(size<=MAX,'MCP response too large.')
      body+=decoder.decode(value,{stream:!done})
      if(sse){
        const blocks=body.split(/\r?\n\r?\n/)
        body=done?'':blocks.pop()!
        for(const block of blocks){
          const message=block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')
          if(message&&message!=='[DONE]'){
            const event=json(message)
            if(event?.id===id)return event
          }
        }
      }
      if(done)break
    }
    ensure(!sse,'MCP stream ended before a matching response.')
    return json(body)
  } finally {await reader.cancel().catch(()=>{})}
}

export class MCP implements MemoryBackend {
  readonly mode:'cloud'|'local'
  readonly datapack:string
  readonly conversations:RunConversations
  #url:string
  #key:string
  #send:Transport
  #id=0
  #session=''
  #protocol=''
  #schemas=new Map<string,Schema>()
  #ready=false
  constructor(mode:'cloud'|'local',send:Transport=fetch,home?:string){
    const {MEKO_API_KEY,MEKO_DATAPACK_ID,MEKO_MCP_URL}=process.env
    ensure(MEKO_API_KEY&&!/\s/.test(MEKO_API_KEY)&&MEKO_DATAPACK_ID&&/^[\w.-]{1,128}$/.test(MEKO_DATAPACK_ID),
      'Live backend needs MEKO_API_KEY and MEKO_DATAPACK_ID in the environment. No fallback performed.')
    ensure(!MEKO_MCP_URL||MEKO_MCP_URL===endpoints[mode],'MCP URL must match the selected built-in endpoint.')
    this.mode=mode
    this.datapack=MEKO_DATAPACK_ID
    this.#key=MEKO_API_KEY
    this.#url=endpoints[mode]
    this.#send=send
    this.conversations=new RunConversations(mode,this.datapack,()=>this.discover(),home)
  }
  #privateValues(args:Data){
    // Protect the actual outgoing values even if the environment changes.
    return {key:this.#key,fields:[this.#session,this.datapack,args.conversation_id,args.text,args.input,args.output,args.query]}
  }
  async #rpc(method:string,params:Data,notify=false):Promise<any>{
    const id=++this.#id
    const headers:Record<string,string>={'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      Authorization:'Bearer '+this.#key,'User-Agent':'relay-memory/1.0'}
    if(this.#session)headers['Mcp-Session-Id']=this.#session
    if(this.#protocol)headers['MCP-Protocol-Version']=this.#protocol
    try {
      const res=await this.#send(this.#url,{method:'POST',redirect:'error',headers,signal:AbortSignal.timeout(20000),
        body:JSON.stringify({jsonrpc:'2.0',id:notify?undefined:id,method,params})})
      ensure(res.ok,'MCP HTTP '+res.status+'. No automatic retry.')
      if(notify){await res.body?.cancel();return}
      if(method==='initialize') this.#session=res.headers.get('mcp-session-id')??''
      const reply=await readRPC(res,id)
      ensure(reply?.jsonrpc==='2.0'&&reply.id===id,'Invalid MCP response or RPC error.')
      if(reply.error&&method==='tools/call'&&!params.name.startsWith('datapack_')){
        throw toolFault(reply.error,this.#privateValues(params.arguments))
      }
      ensure(!reply.error&&reply.result!=null,'Invalid MCP response or RPC error.')
      return reply.result
    } catch(err){if(err instanceof Fault)throw err;throw new Fault('MCP transport failed or timed out. Check before retrying a write.')}
  }
  async discover(){
    if(!this.#ready){
      const hello=await this.#rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'relay-memory',version:'1.0.0'}})
      ensure(supported.includes(hello.protocolVersion),'Unsupported MCP protocol.')
      this.#protocol=hello.protocolVersion
      await this.#rpc('notifications/initialized',{},true)
      let cursor:string|undefined
      for(let n=0;n<20;n++){
        const page=await this.#rpc('tools/list',cursor?{cursor}:{})
        ensure(Array.isArray(page.tools),'Invalid MCP catalog.')
        for(const t of page.tools)this.#schemas.set(t.name,t.inputSchema??{})
        cursor=page.nextCursor
        if(!cursor)break
      }
      ensure(!cursor,'MCP catalog pagination exceeded.')
      for(const name of tools)ensure(this.#schemas.has(name),'MCP tool unavailable: '+name)
      this.#ready=true
    }
    const field=(k:string)=>typeof k==='string'&&/^[a-zA-Z_][\w.-]{0,127}$/.test(k)&&!k.includes(this.#key)&&!k.startsWith('mko_tkn_')
    return [...this.#schemas].filter(([n])=>allowed.includes(n))
      .map(([name,s])=>({name,required:(s.required??[]).filter(field),properties:Object.keys(s.properties??{}).filter(field)}))
  }
  async #invoke(name:string,args:Data){
    if(!this.#ready)await this.discover()
    const schema=this.#schemas.get(name)
    ensure(schema&&allowed.includes(name),'Unsupported MCP tool.')
    if(!name.startsWith('datapack_'))ensure(args.datapack_id===this.datapack,'Datapack mismatch.')
    const sent={...args}
    if(schema.properties){
      for(const k of Object.keys(sent)){
        if(!Object.hasOwn(schema.properties,k)&&!schema.required?.includes(k)){
          // Older catalogs omit initial paging controls. Never strip a
          // non-initial page or offset and silently re-read the first page.
          const pagingDefault=(name==='memory_get_all'&&(k==='page_size'||(k==='page'&&args.page===1)))||
            (name==='conversation_list'&&k==='offset'&&args.offset===0)
          ensure(pagingDefault||['agent_id','limit','seed','metadata','title','conversation_id','force_source'].includes(k),
            'Check MCP schema for '+name+' ('+k+').')
          delete sent[k]
        }
      }
    }
    // Validate after dropping optional fields the catalog does not support.
    ensure(!Object.hasOwn(sent,'metadata')||typeof sent.metadata==='string','MCP metadata must be a string.')
    ensure((schema.required??[]).every(k=>Object.hasOwn(sent,k)&&sent[k]!=null),
      'Missing required MCP fields for '+name+'. Check the advertised tool schema.')
    return this.#rpc('tools/call',{name,arguments:sent})
  }
  async call(name:string,args:Data){
    return unpack(await this.#invoke(name,args),name,this.#privateValues(args))
  }
  async doctor(){
    // Like meko-cli's read-only lookup, supply an ID without creating a
    // stored conversation. Use one fresh value for this check and its pages.
    const conversation=randomUUID()
    let stage='MCP discovery',raw:unknown
    const probe=async(name:'datapack_list'|'datapack_search',args:Data)=>{
      stage=name
      raw=undefined
      const schema=this.#schemas.get(name)
      ensure(schema,'MCP tool unavailable: '+name)
      if(Object.hasOwn(schema.properties??{},'conversation_id')||schema.required?.includes('conversation_id')){
        args.conversation_id=conversation
      }
      if(name==='datapack_list'&&schema.required?.includes('datapack_id'))args.datapack_id=this.datapack
      raw=await this.#invoke(name,args)
      return datapackPage(unpack(raw,name))
    }
    try {
      const catalog=await this.discover()
      const list=await probe('datapack_list',{})
      ensure(!list.more,'Incomplete datapack list.')
      const matches=list.entries.filter(r=>r.id===this.datapack||r.name===this.datapack)
      ensure(matches.length,'Selected datapack absent from list.')
      ensure(matches.length===1,'Ambiguous datapack selection. Select a unique ID.')
      const [target]=matches
      const seen=new Set<string>()
      let cursor:string|undefined
      for(let n=0;n<20;n++){
        const page=await probe('datapack_search',{name:target.name,...(cursor?{cursor}:{})})
        if(page.entries.some(r=>r.id===target.id&&r.name===target.name))return {matched:true,catalog}
        ensure(page.more,'Datapack search mismatch.')
        cursor=page.cursor
        ensure(typeof cursor==='string'&&cursor.trim()&&!seen.has(cursor),'Missing or repeated datapack search cursor.')
        seen.add(cursor)
      }
      throw new Fault('Datapack search pagination exceeded.')
    }catch(err){
      const reason=err instanceof Fault?err.message:'Unexpected MCP response.'
      throw new Fault('Doctor failed at '+stage+'. '+reason+'\nTool result shape: '+resultShape(raw))
    }
  }
  async upload(v:Data,filename:string,bytes:Buffer) {
    const p=v.presigned_post??v.upload??(typeof v.presigned_url==='object'?v.presigned_url:v)
    let url:URL
    try {url=new URL(p.url??p.upload_url??p.presigned_url)} catch {throw new Fault('Unknown document upload URL shape.')}
    const cloud=url.protocol==='https:'&&!url.port&&/(^|\.)((s3[.-][a-z0-9.-]+|s3)\.amazonaws\.com|mekodata\.ai)$/.test(url.hostname)
    const ok=this.mode==='cloud'?cloud:url.origin==='http://127.0.0.1:7777'
    ensure(ok&&!url.username&&!url.password,'Unexpected document upload destination.')
    const fields=p.fields??p.form_fields??p.upload_fields
    ensure(fields && typeof fields==='object' && !Array.isArray(fields),'Expected presigned POST fields.')
    const form=new FormData()
    for(const [k,x] of Object.entries(fields)) {
      ensure(typeof x==='string'&&k!=='file','Invalid upload field.')
      form.append(k,x)
    }
    form.append('file',new Blob([new Uint8Array(bytes)]),filename)
    // No MCP headers, cookies or redirects on the presigned upload.
    try {
      const res=await this.#send(url.href,{method:'POST',redirect:'error',credentials:'omit',body:form,signal:AbortSignal.timeout(20000)})
      ensure(res.ok,'Upload not accepted.')
      await res.body?.cancel()
    } catch {throw new Fault('Document upload failed. Check upload status before retrying.')}
  }
}
