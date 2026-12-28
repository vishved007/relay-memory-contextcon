import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {intake,ticket} from '../src/agents/intake.ts'
import {Fault} from '../src/core.ts'
import {MCP,unpack} from '../src/meko/client.ts'
import {asMemory,Session} from '../src/session.ts'
import {simulated,strictCatalog} from './conversation-wire.ts'
import {packed,wire} from './doctor-wire.ts'
import {setup} from './setup.ts'

const args={text:'private-memory-text',conversation_id:'private-thread',datapack_id:'pack07'}
function marker(t:TestContext){
  process.env.MEKO_DATAPACK_ID=args.datapack_id
  process.env.MEKO_API_KEY=randomUUID() // only compared inside the offline simulation
  t.after(()=>{delete process.env.MEKO_API_KEY;delete process.env.MEKO_DATAPACK_ID})
  return process.env.MEKO_API_KEY
}

test('live08 intake sends scoped text for five records and the checkpoint even when optional fields are advertised',async t=>{
  const {root}=setup(t)
  marker(t)
  const catalog=strictCatalog()
  // Simulate a service that accepts optional JSON strings but rejects objects.
  for(const key of ['metadata','messages'])catalog.memory_add.properties[key]={type:'string'}
  const {calls,send}=simulated(root,'pack07',catalog,({name,arguments:a})=>{
    if(name==='memory_add'&&['metadata','messages'].some(k=>k in a&&typeof a[k]!=='string')){
      return {isError:true,content:[{type:'text',text:'metadata must be a JSON string'}]}
    }
  })
  const client=new MCP('cloud',send,root)
  const s=new Session(client,'live08','intake')
  const ledger=await intake(s,ticket())
  const writes=calls.filter(c=>c.name==='memory_add').map(c=>c.arguments)
  assert.equal(writes.length,6)
  const texts=[...ledger.records.map(asMemory),'RELAYHEAD[live08] checkpoint 1 '+s.head]
  assert.deepEqual(writes,texts.map(text=>({text,conversation_id:calls[1].arguments.conversation_id,
    datapack_id:'pack07',agent_id:'relay-intake'})))
  const saved=await new Session(client,'live08','auditor').restore()
  assert.deepEqual(saved.records,ledger.records)
  assert.deepEqual(saved.records[0].evidence_links,['ticket','packet-v1'])
  assert.equal(saved.records[0].supersedes,null)
  assert.equal(saved.ids.P01,'mem-1')
})

test('CLI reports a sanitized tool failure after artifact_put and stops with one failed write',t=>{
  const {root}=setup(t)
  const run=spawnSync(process.execPath,['--import','./tests/offline.mjs','--import','./tests/conversation-wire.ts',
    'src/cli.ts','intake','--run','live08'],{encoding:'utf8',timeout:15000,
    env:{...process.env,RELAY_HOME:root,RELAY_WIRE_ROOT:root,RELAY_WIRE_MEMORY_ERROR:'1'}})
  assert.equal(run.status,1,run.stderr)
  assert.match(run.stdout,/artifact_put OK.*\nmemory_add ERROR/)
  assert.match(run.stderr,/metadata must be a JSON string/)
  assert.equal(run.stderr.trim().split('\n').length,1)
  assert.doesNotMatch(run.stdout+run.stderr,/Bearer|[0-9a-f]{8}-[0-9a-f]{4}-|RM\[|Lens passed|input_value|\bat .*\.ts:/i)
  const journal=readFileSync(join(root,'out/cloud/live08/operations.ndjson'),'utf8')
  assert.doesNotMatch(journal,/metadata must be|Bearer|input_value/)
  const calls=journal.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(calls.filter(c=>c.tool==='memory_add').length,1)
  assert.equal(calls.at(-1).tool,'memory_add')
  assert.equal(calls.at(-1).ok,false)
})

test('chunked SSE keeps validation text and removes credentials, echoed inputs and terminal controls',async t=>{
  const secret=marker(t)
  const mock=wire(()=>({isError:true,content:[{type:'text',text:
    '\x1b[31mmetadata\nInput should be a valid string\x1b[0m '+secret+' '+args.text+' '+args.conversation_id+
    ' pack07 test-session mko_tkn_otherMarker Bearer anotherMarker api_key=fakeValue desk@example.invalid'+
    ' [type=string_type, input_value=private-note, input_type=dict]'}]}))
  const client=new MCP('local',mock.send)
  delete process.env.MEKO_API_KEY // the instance must still guard the value it actually sent
  await assert.rejects(client.call('memory_add',args),e=>{
    assert.ok(e instanceof Fault)
    assert.match(e.message,/metadata Input should be a valid string/)
    assert.ok(!e.message.includes(secret))
    assert.doesNotMatch(e.message,/private-|test-session|pack07|mko_tkn_|Bearer|anotherMarker|fakeValue|example.invalid|[\r\n\x1b]/)
    return true
  })
  assert.equal(mock.calls.length,1)
})

test('short request values do not garble validation messages or disable redaction of quoted keys',async t=>{
  const key=marker(t)
  process.env.MEKO_DATAPACK_ID='p'
  const mock=wire(()=>({isError:true,content:[{type:'text',text:'[MCP] Invalid arguments: Expected encoded metadata. '+
    '"api_key": "other-sample" "password": "private value" '+ 'x'.repeat(330)+key}]}))
  await assert.rejects(new MCP('cloud',mock.send).call('memory_add',{text:'x',datapack_id:'p',conversation_id:'c'}),e=>{
    assert.ok(e instanceof Fault)
    assert.match(e.message,/Expected encoded metadata/)
    assert.doesNotMatch(e.message,/other-sample|private value/)
    assert.ok(!e.message.includes(key.slice(0,8)))
    return true
  })
})

test('structured and JSON text errors retain the diagnostic without dumping the response',()=>{
  const detail=[{msg:'Expected encoded metadata',input:'private-input',ctx:{key:'private-context'}}]
  const value={error:'invalid_metadata',detail,extra:'private-extra'}
  for(const result of [
    {isError:true,structuredContent:{result:JSON.stringify(value)}},
    {isError:true,content:[{type:'image',data:'private-image'},{type:'text',text:JSON.stringify(value)}]},
    packed({error:{message:'Expected encoded metadata'},request:'private-body'}),
    packed({data:{detail}}),packed({ok:false,message:'Expected encoded metadata'})
  ]){
    assert.throws(()=>unpack(result,'memory_add'),e=>{
      assert.ok(e instanceof Fault)
      assert.match(e.message,/Expected encoded metadata/)
      assert.doesNotMatch(e.message,/private-/)
      return true
    })
  }
})

test('legacy error text with isError false is actionable while arbitrary malformed replies stay private',()=>{
  const text='Error: metadata must be a valid JSON string.'
  for(const result of [{content:[{type:'text',text}]},{structuredContent:{result:text},isError:false}]){
    assert.throws(()=>unpack(result,'memory_add'),/metadata must be a valid JSON string/)
  }
  assert.throws(()=>unpack({content:[{type:'text',text:'private-unparsed'}]},'memory_add'),/Invalid JSON/)
})

test('a matching tools/call RPC error surfaces only sanitized text and is never retried',async t=>{
  const key=marker(t)
  const mock=wire(()=>Response.json({jsonrpc:'2.0',id:4,error:{code:-32602,
    message:'Invalid params for memory_add '+key,data:{request:'private-payload'}}}))
  await assert.rejects(new MCP('cloud',mock.send).call('memory_add',args),e=>{
    assert.ok(e instanceof Fault)
    assert.match(e.message,/Invalid params for memory_add/)
    assert.ok(!e.message.includes(key))
    assert.doesNotMatch(e.message,/private-/)
    return true
  })
  assert.equal(mock.calls.length,1)
})

test('missing, non-text and oversized error bodies cannot leak raw results or bypass failure',()=>{
  for(const result of [{content:[]},{content:[{type:'image',data:'private-image'}]},
    {structuredContent:{unexpected:'private-field'}},{content:[{type:'text',text:'metadata invalid '+ 'x'.repeat(10000)}]}]){
    assert.throws(()=>unpack({...result,isError:true},'memory_add'),e=>{
      assert.ok(e instanceof Fault)
      assert.match(e.message,/Meko tool failed/)
      assert.ok(e.message.length<=512)
      assert.doesNotMatch(e.message,/private-/)
      return true
    })
  }
})
