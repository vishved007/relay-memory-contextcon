// CLI preload and injectable MCP transport. Only synthetic, local test files.
import {appendFileSync,existsSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Fixture} from '../src/meko/fixture.ts'
import {type Data} from '../src/core.ts'
import {type Transport} from '../src/meko/client.ts'
import {packed} from './doctor-wire.ts'

function schema(required:string[],optional:string[]=[]){
  return {type:'object',required,properties:Object.fromEntries([...required,...optional].map(k=>[k,k==='metadata'?{type:'string'}:{}]))}
}
const c='conversation_id',d='datapack_id',a='agent_id'
export function strictCatalog(){
  return {
    conversation_create:schema([a,'session_id'],[d,'title','metadata']),
    conversation_add_message:schema([c,'input','output'],[a,d,'seed','metadata']),
    // Required fields from the live catalog in the bug report.
    knowledgebase_search:schema(['query',c,d],[a,'limit']),
    context_search:schema(['query',c],[a,d,'limit']),
    memory_add:schema(['text',c],[a,'run_id','metadata','messages',d]),
    memory_search:schema(['query',c],[a,d,'limit']),
    memory_get_all:schema([c],[a,d,'page','page_size']),
    memory_promote:schema([c,'memory_ids'],[a,d]),
    knowledgebase_upload_document:schema([c,d,'filename','size','content_hash','content_head_base64']),
    knowledgebase_document_status:schema([c,d,'document_key']),
    artifact_put:schema([c,d,'content_base64','filename'],[a,'content_type']),
    artifact_get:schema([c,d,'content_hash'],[a]),
    conversation_list:schema([d],[a,'limit','offset'])
  }
}

export type Request={name:string,arguments:Data}
export function simulated(root:string,pack='pack07',catalog:Data=strictCatalog(),
  respond?:(req:Request)=>unknown){
  const db=new Fixture(root,pack)
  const calls:Request[]=[]
  const log=join(root,'requests.jsonl')
  const send:Transport=async(_,opts)=>{
    const req=JSON.parse(String(opts.body))
    const reply=(result:unknown)=>Response.json({jsonrpc:'2.0',id:req.id,result})
    if(req.method==='initialize')return reply({protocolVersion:'2025-03-26'})
    if(req.method==='notifications/initialized')return new Response(null,{status:202})
    if(req.method==='tools/list')return reply({tools:Object.entries(catalog).map(([name,inputSchema])=>({name,inputSchema}))})
    if(req.method!=='tools/call')throw new Error('Unexpected method')
    const {name,arguments:args}=req.params
    calls.push(req.params)
    appendFileSync(log,JSON.stringify(req.params)+'\n')
    const spec=catalog[name]
    if(!spec||args.datapack_id!==pack||spec.required.some((k:string)=>args[k]==null)||
      Object.keys(args).some(k=>!Object.hasOwn(spec.properties,k)&&!spec.required.includes(k)))throw new Error('Invalid tool arguments')
    // Reproduce live09 after decoding the JSON-RPC request, before any write.
    if('metadata' in args&&typeof args.metadata!=='string'){
      return reply({isError:true,content:[{type:'text',text:'metadata: Input should be valid string'}]})
    }
    const custom=respond?.(req.params)
    if(custom!==undefined)return reply(custom)
    const data=existsSync(db.file)?JSON.parse(readFileSync(db.file,'utf8')):{conversations:{}}
    if(name==='conversation_list'){
      const rows=Object.entries(data.conversations).map(([id,v]:[string,any])=>({id,agent_id:v.role,title:v.title}))
      return reply(packed({datapack_id:pack,conversations:rows,has_more:false}))
    }
    if(name==='conversation_create'){
      // Use an opaque server ID unrelated to the supplied deduplication key.
      const id=data.sessions?.[args.session_id]??randomUUID().replaceAll('-','')
      data.sessions??={}
      data.sessions[args.session_id]=id
      data.conversations[id]??={role:args.agent_id,title:args.title,turns:[]}
      mkdirSync(join(root,'.relay'),{recursive:true})
      writeFileSync(db.file,JSON.stringify({docs:{},artifacts:{},memories:[],...data}))
      return reply(packed({id,agent_id:args.agent_id,title:args.title}))
    }
    if((Object.hasOwn(spec.properties,c)||spec.required.includes(c))&&!data.conversations[args.conversation_id])throw new Error('Unknown conversation')
    const result=await db.call(name,args)
    if(name==='memory_get_all'){
      // The Meko listing calls the memory text "data".
      return reply(packed({...result,memories:result.memories.map(({id,text}:Data)=>({id,data:text}))}))
    }
    if(name==='memory_add')return reply(packed({results:[{id:result.id,memory:args.text,event:'ADD'}]}))
    return reply(packed(result))
  }
  return {send,db,calls,log}
}

if(process.env.RELAY_WIRE_ROOT){
  // Loaded after offline.mjs, which has removed provider settings and blocked sockets.
  process.env.RELAY_BACKEND='cloud'
  process.env.MEKO_DATAPACK_ID='pack07'
  process.env.MEKO_API_KEY=randomUUID()
  globalThis.fetch=simulated(process.env.RELAY_WIRE_ROOT,'pack07',strictCatalog(),({name,arguments:a})=>{
    if(name==='memory_add'&&process.env.RELAY_WIRE_MEMORY_ERROR==='1'){
      return {isError:true,content:[{type:'text',text:'metadata must be a JSON string\n'+
        process.env.MEKO_API_KEY+' Authorization: Bearer '+process.env.MEKO_API_KEY+' input_value='+a.text}]}
    }
  }).send as typeof fetch
}
