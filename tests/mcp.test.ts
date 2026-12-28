import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {MCP,endpoints,unpack,type Transport} from '../src/meko/client.ts'
import {Cloud} from '../src/meko/cloud.ts'
import {Local} from '../src/meko/local.ts'
import {tools,hits,type MemoryBackend} from '../src/meko/backend.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {build} from '../src/agents/builder.ts'
import {review} from '../src/agents/reviewer.ts'
import {approve} from '../src/agents/human.ts'
import {setup} from './setup.ts'

// Ephemeral random test marker for matching headers in memory. No provider
// credential, external endpoint, listening server or real network in these tests.
function env(t:TestContext) {
  process.env.MEKO_API_KEY=crypto.randomUUID()
  process.env.MEKO_DATAPACK_ID='walkthrough'
  t.after(()=>{delete process.env.MEKO_API_KEY;delete process.env.MEKO_DATAPACK_ID;delete process.env.MEKO_MCP_URL})
}
function rig(t:TestContext,backend:MemoryBackend,mode:'local'|'cloud'='cloud'){
  env(t)
  const history:any[]=[]
  const send:Transport=async (url,opt)=>{
    assert.equal(url,endpoints[mode])
    const req=JSON.parse(String(opt.body)),headers=new Headers(opt.headers)
    assert.equal(headers.get('authorization'),'Bearer '+process.env.MEKO_API_KEY)
    assert.equal(opt.redirect,'error')
    if(req.method!=='initialize'){
      assert.equal(headers.get('mcp-session-id'),'simulation')
      assert.equal(headers.get('mcp-protocol-version'),'2025-06-18')
    }
    history.push(req)
    const reply=(result:any)=>JSON.stringify({jsonrpc:'2.0',id:req.id,result})
    if(req.method==='initialize')return new Response(reply({protocolVersion:'2025-06-18'}),{headers:{'Mcp-Session-Id':'simulation'}})
    if(req.method==='notifications/initialized')return new Response(null,{status:202})
    if(req.method==='tools/list'){
      const first=!req.params.cursor
      const names=first?[...tools]:['datapack_list','datapack_search']
      return new Response(reply({tools:names.map(name=>({name,inputSchema:{required:name.startsWith('datapack_')?[]:['datapack_id']}})),
        nextCursor:first?'second':undefined}))
    }
    assert.equal(req.method,'tools/call')
    const name=req.params.name,a=req.params.arguments
    assert.ok(!('scope' in a))
    const out=name.startsWith('datapack_')?{datapacks:[{id:'walkthrough',name:'Sandbox'}]}:await backend.call(name,a)
    const payload=reply({content:[{type:'text',text:JSON.stringify({data:out})}]})
    if(name==='context_search') {
      const sse=': keepalive\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: '+payload+'\r\n\r\n'
      return new Response(new ReadableStream({start(c){
        const enc=new TextEncoder();c.enqueue(enc.encode(sse.slice(0,42)));c.enqueue(enc.encode(sse.slice(42)))
      }}),{headers:{'content-type':'text/event-stream'}})
    }
    return new Response(payload)
  }
  return {client:new MCP(mode,send),history}
}

test('both real backends refuse missing environment with no automatic fallback',()=>{
  assert.throws(()=>new Cloud(),/environment/)
  assert.throws(()=>new Local(),/environment/)
})
test('rejects alternate, insecure or credential-bearing remote origins before transport',t=>{
  env(t)
  for(const url of ['https://example.invalid/mcp','http://mcp.mekodata.ai/mcp',endpoints.cloud+'?x=1',endpoints.local]){
    process.env.MEKO_MCP_URL=url
    assert.throws(()=>new Cloud(),/built-in/)
  }
})
test('distinct source buckets, nested results, structured replies and unavailable sources',()=>{
  const v=unpack({structuredContent:{memory:{results:[{memory:'one',score:0.6}]},
    knowledge_base:{hits:[{chunk_text:'two'}]},conversation:{results:[{output:'three'}]}}})
  assert.deepEqual(hits(v).map(x=>x.text),['one','two','three'])
  assert.throws(()=>hits({memory:{status:'failed'}}))
  assert.throws(()=>unpack({isError:true}))
  assert.throws(()=>unpack({structuredContent:{data:{error:'no'}}}))
  assert.throws(()=>unpack({structuredContent:{conversation_search_skipped:'quota_exceeded'}}))
  assert.throws(()=>unpack({content:[{type:'text',text:'not JSON'}]}))
})
test('local MCP initialization, paged catalog, datapack verification and strict scope',async t=>{
  const h=setup(t),r=rig(t,h.backend,'local')
  const check=await r.client.doctor()
  assert.ok(check.matched)
  assert.equal(r.history.filter(x=>x.method==='tools/list').length,2)
  await assert.rejects(r.client.call('memory_search',{datapack_id:'unrelated'}),/mismatch/)
  await assert.rejects(r.client.call('unknown',{}),/Unsupported/)
})
test('MCP rehearsal transports the whole workflow and requires exact, previewed human promotion',async t=>{
  const h=setup(t),r=rig(t,h.backend)
  await intake(h.session('intake',r.client),ticket())
  const b=rig(t,h.backend)
  await build(h.session('builder',b.client),true)
  const v=rig(t,h.backend)
  const l=await review(h.session('reviewer',v.client))
  assert.equal(l.checks?.passed,true)
  for(const client of [b,v])assert.equal(client.history.find(x=>x.method==='tools/call').params.name,'context_search')
  assert.deepEqual(l.promotions,[])
  const a=rig(t,h.backend)
  const preview=await approve(h.session('human',a.client),'V01')
  assert.match(preview,/removes the private copy/)
  assert.ok(preview.includes(l.ids.V01))
  await assert.rejects(approve(h.session('human',a.client),'V01','mismatch'),/Approval ID/)
  await approve(h.session('human',a.client),'V01',l.ids.V01)
  const after=await h.session('auditor',a.client).restore()
  assert.equal(after.promotions[0].approver,'human')
  assert.equal(after.promotions[0].id,'V01')
  await assert.rejects(approve(h.session('human',a.client),'V01',l.ids.V01),/eligible/)
  assert.ok(!readFileSync(h.backend.file,'utf8').includes(process.env.MEKO_API_KEY!))
})
test('changing the candidate between preview and sign-off prevents promotion',async t=>{
  const h=setup(t),{client}=rig(t,h.backend)
  await intake(h.session('intake',client),ticket())
  const l=await build(h.session('builder',client),true)
  await approve(h.session('human',client),'F03')
  const db=JSON.parse(readFileSync(h.backend.file,'utf8'))
  db.memories.find((m:any)=>m.id===l.ids.F03).text='changed'
  writeFileSync(h.backend.file,JSON.stringify(db))
  await assert.rejects(approve(h.session('human',client),'F03',l.ids.F03),/changed/)
})
test('multipart transfer sends only form fields and file, with no bearer or redirects',async t=>{
  env(t)
  let seen=0
  const c=new MCP('cloud',async(url,options)=>{
    seen++
    assert.equal(new Headers(options.headers).has('authorization'),false)
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    assert.equal((options.body as FormData).get('key'),'contract.md')
    assert.ok((options.body as FormData).get('file') instanceof Blob)
    return new Response(null,{status:204})
  })
  const post=(url:string)=>c.upload({url,fields:{key:'contract.md'}},'contract.md',Buffer.from('synthetic'))
  await post('https://demo.s3.us-west-2.amazonaws.com/')
  for(const u of ['https://example.invalid/','http://demo.s3.amazonaws.com','https://mekodata.ai.example.invalid'])await assert.rejects(post(u),/destination/)
  assert.equal(seen,1)
})
test('an HTTP error or invalid RPC response leaks no transport data and has no retry',async t=>{
  env(t)
  for(const response of [new Response('sensitive example',{status:403}),new Response('{"id":42,"error":"sensitive example"}')]){
    let calls=0
    const c=new MCP('cloud',async()=>{calls++;return response})
    await assert.rejects(c.discover(),e=>e instanceof Error&&!e.message.includes('sensitive example')&&!e.message.includes(process.env.MEKO_API_KEY!))
    assert.equal(calls,1)
  }
})
test('mandatory tools missing at discovery stop all context writes',async t=>{
  env(t)
  const c=new MCP('cloud',async(_,o)=>{
    const r=JSON.parse(String(o.body))
    if(r.method==='notifications/initialized')return new Response(null,{status:202})
    return Response.json({jsonrpc:'2.0',id:r.id,result:r.method==='initialize'?{protocolVersion:'2025-06-18'}:{tools:[]}})
  })
  await assert.rejects(c.discover(),/unavailable/)
})
