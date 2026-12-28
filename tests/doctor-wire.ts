// Synthetic MCP replies. No provider, proxy, socket, or credential is involved.
import {randomUUID} from 'node:crypto'
import {tools} from '../src/meko/backend.ts'
import type {Transport} from '../src/meko/client.ts'
import type {Data} from '../src/core.ts'

export const row={datapack_id:'pack-42',datapack_name:'example-pack',grant:'owner'}
export function page(rows:Data[]=[row],next=''){
  return {datapacks:rows,has_more:!!next,next_cursor:next,total:null}
}
export function text(value:unknown){
  return {content:[{type:'text',text:JSON.stringify(value)}]}
}
export function packed(value:unknown){
  return {...text(value),structuredContent:{result:JSON.stringify(value)},isError:false}
}

type Tool={name:string,arguments:Data}
type Options={conversation?:'required'|'optional'|'absent',schema?:Data}
export function wire(answer:(tool:Tool)=>unknown,options:Options={}){
  const calls:Tool[]=[],headers:Headers[]=[]
  const send:Transport=async (_,init)=>{
    const req=JSON.parse(String(init.body))
    headers.push(new Headers(init.headers))
    function reply(result:unknown){
      const body=JSON.stringify({jsonrpc:'2.0',id:req.id,result})
      const sse=': keepalive\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\r\ndata: '+body+'\r\n\r\n'
      const bytes=new TextEncoder().encode(sse)
      return new Response(new ReadableStream({start(c){
        for(let i=0;i<bytes.length;i+=31)c.enqueue(bytes.subarray(i,i+31))
        // Keep the stream open. The client must stop at the matching event.
      }}),{headers:{'Content-Type':'text/event-stream; charset=utf-8','Mcp-Session-Id':'test-session'}})
    }
    if(req.method==='initialize')return reply({protocolVersion:'2025-03-26',serverInfo:{name:'Meko',version:'3.2.4'}})
    if(req.method==='notifications/initialized')return new Response(null,{status:202})
    if(req.method==='tools/list'){
      const common=options.conversation==='absent'?{}:{conversation_id:{type:'string'}}
      const required=options.conversation==='required'?['conversation_id']:[]
      return reply({tools:[
        ...tools.map(name=>({name,inputSchema:{}})),
        {name:'datapack_list',inputSchema:options.schema??{properties:{...common,limit:{},query:{}},required}},
        {name:'datapack_search',inputSchema:{properties:{...common,name:{},cursor:{},limit:{}},required}}
      ]})
    }
    if(req.method!=='tools/call')throw new Error('Unexpected method')
    calls.push(req.params)
    const result=answer(req.params)
    return result instanceof Response?result:reply(result)
  }
  return {send,calls,headers}
}

// The CLI tests preload this file after the offline network guard in a child.
if(process.env.RELAY_DOCTOR_TEST_CASE){
  const marker=randomUUID()
  process.env.RELAY_BACKEND='cloud'
  process.env.MEKO_DATAPACK_ID=row.datapack_id
  process.env.MEKO_API_KEY=marker
  const {send}=wire(({name})=>{
    if(name==='datapack_list')return packed([row])
    if(name!=='datapack_search')throw new Error('Unexpected tool')
    if(process.env.RELAY_DOCTOR_TEST_CASE==='success')return packed(page())
    return packed({error:'free_tier_limit_reached',detail:{message:'Bearer '+marker,[marker]:'private-value'},
      [row.datapack_name]:row.datapack_id})
  })
  globalThis.fetch=send as typeof fetch
}
