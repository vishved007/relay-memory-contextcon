import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {ensure,Fault,json,PROJECT,sha,validateRun,type Data,type Mode,type Role} from '../core.ts'
import {identifier} from './backend.ts'
import {assertSanitized} from '../redact.ts'

type Catalog={name:string,properties:string[],required:string[]}[]
type Request=(name:'conversation_create'|'conversation_list',args:Data)=>Promise<Data>

// A Relay run spans several CLI processes. The server's session_id is the
// deduplication key, distinct from both its returned ID and a role's turn UUID.
function runKey(mode:Mode,pack:string,run:string){
  // UUIDv8, with an application-specific hash and RFC variant bits.
  const h=sha(JSON.stringify([PROJECT,mode,pack,validateRun(run)]))
  const variant=((parseInt(h[16],16)&3)|8).toString(16)
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),variant+h.slice(17,20),h.slice(20,32)].join('-')
}

function checkedId(row:Data){
  const id=identifier({conversation_id:row?.conversation_id??row?.id??row?.conversation?.id},'conversation')
  ensure([row.conversation_id,row.id,row.conversation?.id].every(v=>v==null||v===id),
    'Conflicting conversation IDs in MCP response.')
  ensure(row.agent_id==null||row.agent_id===PROJECT,'Conversation owner mismatch.')
  assertSanitized(id)
  return id
}

// A fresh home can find the thread without creating anything, including
// during audit, promotion preview or an already-completed resume.
async function lookup(request:Request,title:string){
  let offset=0
  const found=new Set<string>()
  for(let n=0;n<20;n++){
    const page=await request('conversation_list',{limit:100,offset})
    const rows=page?.conversations??page
    ensure(Array.isArray(rows)&&(page.has_more==null||typeof page.has_more==='boolean'),
      'Invalid conversation listing.')
    for(const row of rows){
      if(row?.agent_id===PROJECT&&row.title===title)found.add(checkedId(row))
    }
    ensure(found.size<=1,'Ambiguous run conversation. Check the selected datapack.')
    if(!page.has_more){
      ensure(found.size,'No matching run conversation. Check the datapack and run ID.')
      return [...found][0]
    }
    ensure(rows.length,'Incomplete conversation listing.')
    offset+=rows.length
  }
  throw new Fault('Conversation pagination exceeded.')
}

export class RunConversations {
  #mode:Mode
  #pack:string
  #home?:string
  #discover:()=>Promise<Catalog>
  #runs=new Map<string,Promise<string|undefined>>()
  constructor(mode:Mode,pack:string,discover:()=>Promise<Catalog>,home?:string){
    this.#mode=mode
    this.#pack=pack
    this.#discover=discover
    this.#home=home
  }
  resolve(run:string,role:Role,request:Request){
    const key=runKey(this.#mode,this.#pack,run)
    const pending=this.#runs.get(key)
    if(pending)return pending
    const opening=this.#open(run,key,role,request)
    this.#runs.set(key,opening)
    // Never retry a failed creation automatically. A subsequent explicit
    // attempt can reconnect with the same deduplication key.
    opening.then(id=>{if(!id)this.#runs.delete(key)},()=>this.#runs.delete(key))
    return opening
  }
  async #open(run:string,key:string,role:Role,request:Request){
    const dir=this.#home&&join(this.#home,'.relay','conversations')
    const file=dir&&join(dir,key+'.json')
    if(file&&existsSync(file)){
      const saved=json(readFileSync(file,'utf8'))
      ensure(saved?.session_id===key,'Mismatched conversation binding.')
      return checkedId(saved)
    }
    const title='Relay '+run+' '+key
    const catalog=await this.#discover()
    const canList=catalog.some(s=>s.name==='conversation_list'&&!s.required.includes('conversation_id'))
    let id:string
    if(role!=='intake'&&canList){
      id=await lookup(request,title)
    }else{
      if(role!=='intake'){
        // Older catalogs can read the ID from the verified ledger itself.
        const needsId=catalog.some(s=>['context_search','memory_search','memory_get_all','artifact_get'].includes(s.name)
          &&[...s.properties,...s.required].includes('conversation_id'))
        if(!needsId)return undefined
        ensure(role==='builder'||role==='reviewer',
          'Run conversation unavailable. Use the original RELAY_HOME or a server supporting conversation_list.')
      }
      id=checkedId(await request('conversation_create',{session_id:key,title}))
    }
    if(dir&&file){
      // Routing only. Decisions and checkpoints are always read from Meko.
      mkdirSync(dir,{recursive:true,mode:0o700})
      writeFileSync(file,JSON.stringify({session_id:key,conversation_id:id})+'\n',{flag:'wx',mode:0o600})
    }
    return id
  }
}
