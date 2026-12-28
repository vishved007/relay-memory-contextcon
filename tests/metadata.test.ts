import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Fault,PROJECT,record,type Data} from '../src/core.ts'
import {Session,asMemory} from '../src/session.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {MCP,type Transport} from '../src/meko/client.ts'
import {chooseFix,orderEvidence} from '../src/local-model.ts'
import {simulated,strictCatalog} from './conversation-wire.ts'
import {wire,packed,page,row} from './doctor-wire.ts'
import {setup} from './setup.ts'

// Random comparison markers for intercepted requests. The offline preload
// blocks sockets and DNS, including for the two optional loopback callers.
function environment(t:TestContext,pack='pack07'){
  process.env.MEKO_DATAPACK_ID=pack
  process.env.MEKO_API_KEY=randomUUID()
  t.after(()=>{delete process.env.MEKO_DATAPACK_ID;delete process.env.MEKO_API_KEY})
}

for(const mode of ['cloud','local'] as const){
  test('live09 '+mode+' writes five text records, one JSON-string turn and a restorable checkpoint',async t=>{
    environment(t)
    const {root}=setup(t),catalog=strictCatalog()
    if(mode==='local')catalog.conversation_add_message.required.push('metadata')
    const {calls,send}=simulated(root,'pack07',catalog)
    const client=new MCP(mode,send,root),s=new Session(client,'live09','intake')
    const ledger=await intake(s,ticket())
    const pos=calls.findIndex(c=>c.name==='conversation_add_message')
    assert.equal(calls.filter(c=>c.name==='conversation_add_message').length,1)
    const turn=calls[pos].arguments
    assert.equal(typeof turn.metadata,'string')
    assert.deepEqual(JSON.parse(turn.metadata),{agent_role:'intake',session_id:s.turn.session})
    assert.equal(turn.seed,s.turn.session)
    assert.equal(turn.agent_id,PROJECT)
    assert.equal(turn.input,s.turn.input)
    assert.equal(turn.output,s.turn.output)
    assert.ok(calls.slice(1).every(c=>c.arguments.conversation_id===s.turn.conversation&&c.arguments.datapack_id==='pack07'))
    assert.ok(calls.every((c,i)=>i===pos||!('metadata' in c.arguments)))
    const before=calls.slice(0,pos).filter(c=>c.name==='memory_add')
    assert.deepEqual(ledger.records.map(r=>r.id),['P01','F01','F02','Q01','S01'])
    const scoped=(text:string)=>({agent_id:'relay-intake',datapack_id:'pack07',conversation_id:s.turn.conversation,text})
    assert.deepEqual(before.map(c=>c.arguments),ledger.records.map(r=>scoped(asMemory(r))))
    const after=calls.slice(pos+1).filter(c=>c.name==='memory_add')
    assert.deepEqual(after.map(c=>c.arguments),[scoped('RELAYHEAD[live09] checkpoint 1 '+s.head)])
    assert.deepEqual(await new Session(client,'live09','auditor').restore(),ledger)
  })
}

test('a catalog without turn metadata omits the field and preserves the seed and ledger',async t=>{
  environment(t)
  const {root}=setup(t),catalog=strictCatalog()
  delete catalog.conversation_add_message.properties.metadata
  const {calls,send}=simulated(root,'pack07',catalog)
  const client=new MCP('cloud',send,root)
  const ledger=await intake(new Session(client,'live09','intake'),ticket())
  assert.ok(calls.every(c=>!('metadata' in c.arguments)))
  const turn=calls.find(c=>c.name==='conversation_add_message')!.arguments
  assert.equal(turn.seed,ledger.turns[0].session)
  assert.equal(ledger.turns[0].role,'intake')
  assert.deepEqual(await new Session(client,'live09','auditor').restore(),ledger)
})

test('MCP rejects non-string metadata before transport and leaves a pre-encoded value unchanged',async t=>{
  environment(t)
  const {root}=setup(t),{calls,send}=simulated(root)
  const client=new MCP('cloud',send,root)
  const create={agent_id:PROJECT,session_id:randomUUID(),datapack_id:'pack07'}
  const message={conversation_id:'thread',agent_id:PROJECT,input:'one',output:'two',datapack_id:'pack07'}
  for(const [name,fields] of [['conversation_create',create],['conversation_add_message',message],
    ['memory_add',{conversation_id:'thread',text:'fact',datapack_id:'pack07'}]] as const){
    await assert.rejects(client.call(name,{...fields,metadata:{agent_role:'intake'}}),/metadata must be a string/)
  }
  assert.equal(calls.length,0)
  const {id}=await client.call('conversation_create',create)
  const metadata=JSON.stringify({agent_role:'intake',session_id:create.session_id})
  await client.call('conversation_add_message',{...message,conversation_id:id,metadata})
  assert.equal(calls[1].arguments.metadata,metadata)
})

test('a failed turn redacts echoed values, does not retry and cannot commit a head',async t=>{
  environment(t)
  const {root}=setup(t),marker=process.env.MEKO_API_KEY!
  const {calls,send}=simulated(root,'pack07',strictCatalog(),({name,arguments:a})=>{
    if(name==='conversation_add_message')return {isError:true,content:[{type:'text',
      text:'metadata: Input should be valid string '+marker+' Authorization: Bearer '+marker+' input_value='+a.metadata}]}
  })
  const s=new Session(new MCP('cloud',send,root),'live09','intake')
  await assert.rejects(intake(s,ticket()),e=>{
    assert.ok(e instanceof Fault)
    assert.match(e.message,/metadata: Input should be valid string/)
    assert.ok(!e.message.includes(marker)&&!e.message.includes(s.turn.session))
    assert.doesNotMatch(e.message,/Bearer|input_value|agent_role|[\r\n]/)
    return true
  })
  assert.equal(calls.filter(c=>c.name==='memory_add').length,5)
  assert.equal(calls.filter(c=>c.name==='conversation_add_message').length,1)
  assert.equal(calls.at(-1)?.name,'conversation_add_message')
  assert.equal(s.turn.calls.at(-1)?.ok,false)
  assert.equal(s.ledger.turns.length,0)
  assert.equal(s.head,null)
})

test('fixture writes continue to omit metadata on every operation',async t=>{
  const h=setup(t),call=h.backend.call.bind(h.backend)
  const seen=new Set<string>()
  h.backend.call=async(name,args)=>{
    seen.add(name)
    assert.ok(!('metadata' in args),name)
    return call(name,args)
  }
  const ledger=await h.finish()
  assert.equal(ledger.phase,'approved')
  for(const name of ['conversation_create','conversation_add_message','memory_add'])assert.ok(seen.has(name))
})

test('discovery and both doctor lookups send no metadata',async t=>{
  environment(t,row.datapack_id)
  const mock=wire(({name})=>packed(name==='datapack_list'?[row]:page()))
  const requests:Data[]=[]
  const client=new MCP('cloud',async(url,init)=>{
    requests.push(JSON.parse(String(init.body)))
    return mock.send(url,init)
  })
  assert.equal((await client.doctor()).matched,true)
  assert.deepEqual(requests.map(r=>r.method),['initialize','notifications/initialized','tools/list','tools/call','tools/call'])
  assert.deepEqual(mock.calls.map(c=>c.name),['datapack_list','datapack_search'])
  assert.ok(requests.every(r=>!('metadata' in r.params)))
  assert.ok(mock.calls.every(c=>!('metadata' in c.arguments)))
})

test('presigned form fields are strings and both loopback model requests omit metadata',async t=>{
  environment(t)
  const forms:FormData[]=[]
  const client=new MCP('cloud',async(_,init)=>{
    forms.push(init.body as FormData)
    return new Response(null,{status:204})
  })
  const upload=(metadata:unknown)=>client.upload({url:'https://demo.s3.us-west-2.amazonaws.com/',fields:{metadata}},
    'contract.md',Buffer.from('synthetic'))
  await assert.rejects(upload({nested:true}),/Invalid upload field/)
  await upload('signed-value')
  assert.equal(forms.length,1)
  assert.equal(forms[0].get('metadata'),'signed-value')
  const decision=record(await setup(t).finish(),'D01')
  process.env.LLM_API_KEY=randomUUID()
  process.env.LLM_MODEL='test-only'
  t.after(()=>{delete process.env.LLM_API_KEY;delete process.env.LLM_MODEL})
  const requests:Data[]=[]
  const reply=(value:unknown):Transport=>async(_,init)=>{
    requests.push(JSON.parse(String(init.body)))
    return Response.json({choices:[{message:{content:JSON.stringify(value)}}]})
  }
  await chooseFix('test',reply({action:'map',citations:['MX-C2','MX-R1']}))
  await orderEvidence(decision,reply(decision.evidence_links))
  assert.equal(requests.length,2)
  for(const req of requests){
    assert.deepEqual(Object.keys(req).sort(),['messages','model','temperature'])
    assert.ok(req.messages.every((m:Data)=>!('metadata' in m)))
  }
})
