import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {MCP} from '../src/meko/client.ts'
import {Session} from '../src/session.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {setup} from './setup.ts'
import {simulated,strictCatalog,type Request} from './conversation-wire.ts'
import {packed} from './doctor-wire.ts'

function cli(t:TestContext){
  const {root}=setup(t),log=join(root,'requests.jsonl')
  const calls=():Request[]=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').map(row=>JSON.parse(row)):[]
  function run(cmd:string,flags:string[]=[],status=0,home=root,run='live07'){
    const pos=calls().length
    const result=spawnSync(process.execPath,['--import','./tests/offline.mjs','--import','./tests/conversation-wire.ts',
      'src/cli.ts',cmd,'--run',run,...flags],{encoding:'utf8',timeout:15000,
      env:{...process.env,RELAY_WIRE_ROOT:root,RELAY_HOME:home}})
    assert.equal(result.status,status,result.stdout+result.stderr)
    return {stdout:result.stdout,stderr:result.stderr,requests:calls().slice(pos)}
  }
  return {root,calls,run}
}

test('intake --run live07 opens one conversation before the very first checkpoint read',t=>{
  const h=cli(t)
  const {requests:r,stdout}=h.run('intake')
  assert.match(stdout,/Lens passed/)
  assert.deepEqual(r.slice(0,3).map(x=>x.name),['conversation_create','memory_search','memory_get_all'])
  assert.equal(r.filter(x=>x.name==='conversation_create').length,1)
  assert.ok(!('conversation_id' in r[0].arguments))
  const id=r[1].arguments.conversation_id
  assert.ok(id&&id!==r[0].arguments.session_id)
  assert.ok(r.slice(1).every(x=>x.arguments.conversation_id===id))
  assert.equal(r.at(-1)?.arguments.text.startsWith('RELAYHEAD[live07] checkpoint 1 '),true)
})

test('separate CLI processes share one returned ID across all tools, roles, promotion and replay',t=>{
  const h=cli(t)
  const intake=h.run('intake')
  const cid=intake.requests[1].arguments.conversation_id
  const b=h.run('builder',['--stop'])
  assert.equal(b.requests[0].name,'context_search')
  const preview=h.run('promote',['--id','F03'])
  assert.ok(preview.requests.every(x=>['memory_search','memory_get_all','artifact_get'].includes(x.name)))
  const mid=preview.stdout.match(/Memory ID: (\S+)/)?.[1]
  assert.ok(mid)
  h.run('promote',['--id','F03','--confirm',mid])
  const resumed=h.run('resume')
  assert.equal(resumed.requests[0].name,'context_search')
  assert.match(resumed.stdout,/Review approved · 13 decisions/)
  assert.ok(resumed.requests.some(x=>x.name==='knowledgebase_search'))
  for(const cmd of ['resume','audit','replay','metrics']){
    const check=h.run(cmd)
    assert.ok(check.requests.every(x=>['memory_search','memory_get_all','artifact_get','context_search'].includes(x.name)))
  }
  const all=h.calls()
  assert.equal(all.filter(x=>x.name==='conversation_create').length,1)
  assert.ok(all.slice(1).every(x=>x.arguments.conversation_id===cid&&x.arguments.datapack_id==='pack07'))
  assert.deepEqual([...new Set(all.map(x=>x.name))].sort(),Object.keys(strictCatalog()).filter(x=>x!=='conversation_list').sort())
  const turns=all.filter(x=>x.name==='conversation_add_message').map(x=>x.arguments)
  assert.ok(turns.every(a=>a.agent_id===all[0].arguments.agent_id))
  assert.ok(turns.every(a=>typeof a.metadata==='string'))
  assert.deepEqual(turns.map(a=>JSON.parse(a.metadata)),['intake','builder','human','reviewer']
    .map((agent_role,i)=>({agent_role,session_id:turns[i].seed})))
  assert.ok(all.every(c=>c.name==='conversation_add_message'||!('metadata' in c.arguments)))
  assert.ok(all.every(c=>c.name!=='memory_add'||!('messages' in c.arguments||'run_id' in c.arguments)))
  assert.equal(new Set(turns.map(a=>a.seed)).size,4)
  const trace=JSON.parse(readFileSync(join(h.root,'out/cloud/live07/trace.json'),'utf8'))
  assert.deepEqual(trace.ledger.turns.map((x:any)=>x.conversation),turns.map(()=>cid))
  assert.deepEqual(trace.ledger.turns.map((x:any)=>({agent_role:x.role,session_id:x.session})),turns.map(a=>JSON.parse(a.metadata)))
})

test('missing fields cause zero calls and duplicate intake reads without storing another turn',t=>{
  const h=cli(t)
  assert.match(h.run('intake',['--incomplete'],2).stderr,/impact, rollback/)
  assert.equal(h.calls().length,0)
  assert.equal(existsSync(join(h.root,'.relay')),false)
  h.run('intake')
  const again=h.run('intake',[],1)
  assert.match(again.stderr,/Run already exists/)
  assert.deepEqual(again.requests.map(x=>x.name),['memory_search','memory_get_all'])
})

test('a clean home recovers the same ID by read-only lookup, with no second create',t=>{
  const h=cli(t)
  const id=h.run('intake').requests[1].arguments.conversation_id
  const b=h.run('builder',['--stop'],0,join(h.root,'other'))
  assert.equal(b.requests[0].name,'conversation_list')
  assert.ok(!('metadata' in b.requests[0].arguments))
  assert.equal(b.requests[1].name,'context_search')
  assert.ok(b.requests.slice(1).every(x=>x.arguments.conversation_id===id))
  const audit=h.run('audit',[],0,join(h.root,'another'))
  assert.ok(audit.requests.every(x=>['conversation_list','memory_search','memory_get_all','artifact_get'].includes(x.name)))
  assert.equal(audit.requests[1].arguments.conversation_id,id)
  assert.equal(h.calls().filter(x=>x.name==='conversation_create').length,1)
})

function fake(t:TestContext){
  const {root}=setup(t)
  process.env.MEKO_API_KEY=randomUUID() // Test marker only, intercepted before any network access.
  t.after(()=>{delete process.env.MEKO_API_KEY;delete process.env.MEKO_DATAPACK_ID})
  function connect({pack='pack07',mode='cloud',home=root,catalog=strictCatalog(),respond}:{
    pack?:string,mode?:'local'|'cloud',home?:string,catalog?:Record<string,any>,respond?:(req:Request)=>unknown
  }={}){
    process.env.MEKO_DATAPACK_ID=pack
    const wire=simulated(root,pack,catalog,respond)
    const client=new MCP(mode,wire.send,home)
    return {...wire,client}
  }
  return {root,connect}
}

test('different runs, datapacks and modes cannot share a conversation binding',async t=>{
  const {connect}=fake(t)
  const ids=new Set(),keys=new Set()
  for(const [pack,mode] of [['pack07','cloud'],['pack08','cloud'],['pack07','local']] as const){
    const {client,calls}=connect({pack,mode})
    for(const run of ['live07','live08']){
      const pos=calls.length
      const s=new Session(client,run,'intake')
      await Promise.all([s.search('memory_search','one'),s.search('context_search','two')])
      assert.equal(calls.length-pos,3)
      const [create,first,second]=calls.slice(pos)
      assert.equal(create.name,'conversation_create')
      assert.equal(first.arguments.conversation_id,second.arguments.conversation_id)
      assert.equal(first.arguments.datapack_id,pack)
      keys.add(create.arguments.session_id)
      ids.add(first.arguments.conversation_id)
    }
  }
  assert.equal(ids.size,6)
  assert.equal(keys.size,6)
})

test('fresh intake reconnects via the same session_id and rejects an existing checkpoint',async t=>{
  const {connect,root}=fake(t),first=connect(),next=connect({home:join(root,'next')})
  const l=await intake(new Session(first.client,'live07','intake'),ticket())
  await assert.rejects(intake(new Session(next.client,'live07','intake'),ticket()),/Run already exists/)
  assert.equal(first.calls[0].arguments.session_id,next.calls[0].arguments.session_id)
  assert.equal(next.calls[1].arguments.conversation_id,l.turns[0].conversation)
  assert.deepEqual(next.calls.map(x=>x.name),['conversation_create','memory_search','memory_get_all'])
})

test('short or malformed create responses stop before search without echoing private values',async t=>{
  const {connect,root}=fake(t)
  const secrets=['private-note',process.env.MEKO_API_KEY!]
  for(const v of [{},{id:''},{conversation_id:'bad value'},{id:'one',conversation_id:'two'},
    {agent_id:'unknown',id:'some-id'},{results:[{id:'wrong-result'}]},
    {id:secrets[1]},{error:'conversation_id_required',detail:secrets[0]},{id:'one',success:false}]){
    const {client,calls}=connect({respond:()=>packed(v)})
    const s=new Session(client,'live07','intake')
    await assert.rejects(intake(s,ticket()),e=>e instanceof Error&&secrets.every(x=>!e.message.includes(x)))
    assert.deepEqual(calls.map(x=>x.name),['conversation_create'])
    assert.equal(s.turn.conversation,undefined)
    assert.equal(existsSync(join(root,'.relay/conversations')),false)
  }
})

test('without a listing or local binding, preview and audit never create a conversation',async t=>{
  const {connect}=fake(t)
  const {conversation_list,...catalog}=strictCatalog()
  const {client,calls}=connect({catalog})
  for(const role of ['human','auditor'] as const){
    await assert.rejects(new Session(client,'live07',role).restore(),/Run conversation unavailable/)
  }
  assert.equal(calls.length,0)
})

test('the run ID enables reads only until begin, including for a cached audit session',async t=>{
  const {connect}=fake(t),{client,calls}=connect()
  const l=await intake(new Session(client,'live07','intake'),ticket())
  const a=new Session(client,'live07','auditor')
  await a.restore()
  assert.equal(a.turn.conversation,undefined)
  await assert.rejects(a.begin('should not write'),/Role/)
  await assert.rejects(a.commit(),/read-only/)
  const b=new Session(client,'live07','builder')
  await b.search('context_search','fresh context')
  await assert.rejects(b.commit(),/read-only/)
  assert.equal(calls.at(-1)?.arguments.conversation_id,l.turns[0].conversation)
  assert.equal(calls.filter(x=>x.name==='conversation_add_message').length,1)
})

test('lookup paginates by offset, ignores unrelated rows, and refuses ambiguous IDs',async t=>{
  const {root,connect}=fake(t),first=connect()
  const l=await intake(new Session(first.client,'live07','intake'),ticket())
  const {agent_id,title}=first.calls[0].arguments,row={id:l.turns[0].conversation,agent_id,title}
  for(const conflict of [true,false]){
    const {client,calls}=connect({home:join(root,'portable'),respond:({name,arguments:a})=>{
      if(name!=='conversation_list')return
      return packed(a.offset?{has_more:false,conversations:[row]}:
        {has_more:true,conversations:[{...row,id:'other',title:conflict?title:'unrelated'}]})
    }})
    const restore=new Session(client,'live07','auditor').restore()
    if(conflict){
      await assert.rejects(restore,/Ambiguous run conversation/)
      assert.equal(calls.length,2)
    }else{
      assert.equal((await restore).rev,1)
      assert.equal(calls[2].arguments.conversation_id,row.id)
    }
    assert.deepEqual(calls.slice(0,2).map(req=>req.arguments.offset),[0,1])
  }
})

test('unsupported fields are omitted and required conversation_id is retained on every memory page',async t=>{
  const {connect}=fake(t),catalog=strictCatalog()
  catalog.artifact_put.required=catalog.artifact_put.required.filter(s=>s!=='conversation_id')
  delete catalog.artifact_put.properties.conversation_id
  delete catalog.memory_get_all.properties.conversation_id // still in required
  const {client,calls}=connect({catalog,respond:({name,arguments:a})=>{
    if(name==='memory_get_all')return packed({memories:[],page:a.page,total_pages:2})
  }})
  await intake(new Session(client,'live07','intake'),ticket())
  const pages=calls.filter(x=>x.name==='memory_get_all').map(x=>x.arguments)
  assert.deepEqual(pages.map(a=>a.page),[1,2,1,2])
  assert.ok(pages.every(a=>a.conversation_id===calls[1].arguments.conversation_id))
  assert.ok(calls.filter(x=>x.name==='artifact_put').every(x=>!('conversation_id' in x.arguments)))
})

test('a catalog without memory paging accepts a complete page, never a truncated head',async t=>{
  const {connect}=fake(t),catalog=strictCatalog()
  delete catalog.memory_get_all.properties.page
  delete catalog.memory_get_all.properties.page_size
  let total=0
  const {client,calls}=connect({mode:'local',catalog,respond:({name})=>
    name==='memory_get_all'?packed({memories:[],total}):undefined})
  const s=new Session(client,'live07','intake')
  assert.equal(await s.latest(),null)
  assert.deepEqual(Object.keys(calls.at(-1)!.arguments).sort(),['agent_id','conversation_id','datapack_id'])
  total=1
  await assert.rejects(s.latest(),/Incomplete memory listing/)
  assert.equal(calls.filter(c=>c.name==='conversation_create').length,1)
})

test('a different cached thread cannot be used to write a restored run',async t=>{
  const {connect,root}=fake(t)
  const {client,calls}=connect()
  for(const run of ['live07','other'])await intake(new Session(client,run,'intake'),ticket())
  const key=calls[0].arguments.session_id
  const other=calls.at(-1)!.arguments.conversation_id
  const file=join(root,'.relay','conversations',key+'.json')
  const saved=JSON.parse(readFileSync(file,'utf8'))
  assert.deepEqual(saved,{session_id:key,conversation_id:calls[1].arguments.conversation_id})
  writeFileSync(file,JSON.stringify({...saved,conversation_id:other}))
  const next=connect()
  await assert.rejects(new Session(next.client,'live07','builder').restore(),/differs from the checkpoint/)
  assert.deepEqual(next.calls.map(c=>c.name),['memory_search','memory_get_all','artifact_get'])
})

test('creation accepts a conversation_id, and a failed first search never retries or starts a turn',async t=>{
  const {connect}=fake(t)
  const id='server-issued-07'
  const {client,calls}=connect({respond:({name})=>name==='conversation_create'
    ?packed({data:{conversation_id:id}}):packed({error:'datapack_access_denied',detail:'private-note'})})
  const s=new Session(client,'live07','intake')
  await assert.rejects(intake(s,ticket()),/datapack_access_denied/)
  assert.deepEqual(calls.map(x=>x.name),['conversation_create','memory_search'])
  assert.equal(calls[1].arguments.conversation_id,id)
  assert.equal(s.turn.conversation,undefined)
  assert.equal(s.turn.calls[1].ok,false)
  await assert.rejects(s.commit(),/read-only/)
})

test('unavailable listing reconnects a cold writer with the documented deduplication key',async t=>{
  const {connect,root}=fake(t),first=connect()
  await intake(new Session(first.client,'live07','intake'),ticket())
  const {conversation_list,...catalog}=strictCatalog()
  const next=connect({catalog,home:join(root,'fresh')})
  const s=new Session(next.client,'live07','builder')
  await s.search('context_search','cold query')
  await s.restore()
  assert.equal(next.calls[0].name,'conversation_create')
  assert.equal(next.calls[0].arguments.session_id,first.calls[0].arguments.session_id)
  assert.ok(next.calls.slice(1).every(x=>x.arguments.conversation_id===first.calls[1].arguments.conversation_id))
})
