import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {MCP,unpack} from '../src/meko/client.ts'
import {Fault} from '../src/core.ts'
import {wire,row,page,packed,text} from './doctor-wire.ts'

function doctor(t:TestContext,answer:Parameters<typeof wire>[0],options?:Parameters<typeof wire>[1],selector=row.datapack_id){
  const mock=wire(answer,options)
  process.env.MEKO_API_KEY=randomUUID() // random marker used only by the in-memory transport
  process.env.MEKO_DATAPACK_ID=selector
  t.after(()=>{delete process.env.MEKO_API_KEY;delete process.env.MEKO_DATAPACK_ID})
  return {...mock,client:new MCP('cloud',mock.send)}
}

test('doctor reads Meko list rows and a search page in structured result JSON over March SSE',async t=>{
  const r=doctor(t,({name})=>packed(name==='datapack_list'?[row]:page()))
  assert.equal((await r.client.doctor()).matched,true)
  assert.deepEqual(r.calls.map(c=>c.name),['datapack_list','datapack_search'])
  assert.equal(r.calls[1].arguments.name,row.datapack_name)
  for(const h of r.headers.slice(1)){
    assert.equal(h.get('mcp-protocol-version'),'2025-03-26')
    assert.equal(h.get('mcp-session-id'),'test-session')
    assert.ok(h.get('user-agent'))
  }
})

test('doctor accepts informational detail with an otherwise valid nested datapack result',async t=>{
  const r=doctor(t,({name})=>text({detail:'Lookup complete',error:null,success:true,
    data:name==='datapack_list'?[{id:row.datapack_id,name:row.datapack_name}]:page()}))
  assert.ok((await r.client.doctor()).matched)
})

test('doctor uses one read-only correlation ID if conversation_id is optional or required',async t=>{
  for(const conversation of ['optional','required','absent'] as const){
    const r=doctor(t,({name,arguments:a})=>{
      if(conversation!=='absent'&&!a.conversation_id)return packed({error:'conversation_id_required',detail:'missing'})
      return text(name==='datapack_list'?[row]:page())
    },{conversation},row.datapack_name)
    assert.ok((await r.client.doctor()).matched)
    assert.deepEqual(r.calls.map(c=>c.name),['datapack_list','datapack_search'])
    const [list,search]=r.calls.map(c=>c.arguments)
    if(conversation==='absent')assert.deepEqual(list,{})
    else assert.match(list.conversation_id,/^[a-f0-9-]{32,36}$/i)
    assert.deepEqual(search,{...list,name:row.datapack_name})
  }
})

test('nested result and data wrappers preserve the payload despite sibling metadata',async t=>{
  const r=doctor(t,({name})=>name==='datapack_list'
    ?{structuredContent:{result:JSON.stringify({data:{items:[row],has_more:false}}),success:true,detail:{count:1}}}
    :text({data:{result:JSON.stringify(page()),error:null}}))
  assert.ok((await r.client.doctor()).matched)
})

test('search carries the exact name, cursor and correlation ID to the next page',async t=>{
  const r=doctor(t,({name,arguments:a})=>{
    if(name==='datapack_list')return text([row])
    return {structuredContent:a.cursor?page():page([{...row,datapack_id:'different'}],'next-page')}
  })
  assert.ok((await r.client.doctor()).matched)
  assert.equal(r.calls.length,3)
  assert.deepEqual(r.calls[2].arguments,{...r.calls[0].arguments,name:row.datapack_name,cursor:'next-page'})
})

test('missing, repeated and endless search cursors cannot produce a match or an unbounded loop',async t=>{
  for(const pattern of ['missing','repeated','endless']){
    let n=0
    const r=doctor(t,({name})=>name==='datapack_list'?text([row]):
      text({...page([]),has_more:true,next_cursor:pattern==='missing'?'':pattern==='repeated'?'same':String(++n)}))
    await assert.rejects(r.client.doctor(),/datapack_search.*(cursor|pagination)/)
    assert.equal(r.calls.length,pattern==='missing'?2:pattern==='repeated'?3:21)
  }
})

test('lookups require a unique exact selection and the same name and ID in both results',async t=>{
  const other={...row,datapack_id:'other-pack'}
  for(const list of [[],[other],[row,other],[null],[{...row,id:'conflict'}],[{datapack_id:row.datapack_id}]]){
    const r=doctor(t,()=>packed(list),{},list.length===2?row.datapack_name:row.datapack_id)
    await assert.rejects(r.client.doctor(),/datapack_list.*(absent|Ambiguous|identity)/)
    assert.equal(r.calls.length,1)
  }
  for(const mismatch of [other,{...row,datapack_name:'example-pack-2'}]){
    const r=doctor(t,({name})=>text(name==='datapack_list'?[row]:page([mismatch])),{},row.datapack_name)
    await assert.rejects(r.client.doctor(),/datapack_search.*mismatch/)
  }
})

test('tool errors, failure details, unsuccessful status and skips cannot be hidden by valid rows',async t=>{
  const good=page()
  const cases=[
    {...packed(good),isError:true},
    packed({error:'conversation_id_required',detail:'missing',data:good}),
    packed({result:good,success:false}),
    packed({data:{error:{code:'datapack_access_denied'},...good}}),
    packed({result:{data:{...good,ok:false}}}),
    packed({...good,status:403}),
    packed({...good,status_code:429}),
    packed({...good,detail:{code:'denied',message:'denied'}}),
    packed({...good,detail:[{msg:'bad request',type:'missing'}]}),
    packed({...good,detail:'Access denied'}),
    packed({...good,detail:'conversation_id_required'}),
    packed({...good,data:{error:'failed'}}),
    packed({result:good,data:{error:'failed'}}),
    text({detail:'standalone message'}),
    text({data:{...good,conversation_search_skipped:'quota_exceeded'}}),
    text({memory_extraction_skipped:'quota_exceeded',result:good}),
    text({...good,datapacks:[row,{error:'invalid'}]})
  ]
  for(const response of cases){
    const r=doctor(t,()=>response)
    await assert.rejects(r.client.doctor(),/datapack_list.*\nTool result shape:/)
    assert.equal(r.calls.length,1)
  }
})

test('known in-band failures are named safely even when MCP isError is false',async t=>{
  for(const code of ['conversation_id_required','datapack_id_required','datapack_access_denied','too_many_datapacks']){
    const r=doctor(t,()=>packed({error:code,detail:'private-detail'}))
    await assert.rejects(r.client.doctor(),err=>{
      assert.ok(err instanceof Fault)
      assert.ok(err.message.includes(code))
      assert.doesNotMatch(err.message,/private-detail/)
      return true
    })
    assert.equal(r.calls.length,1)
  }
})

test('a required datapack_id is scoped to the selected list, and the catalog drops reflected keys',async t=>{
  const schema={properties:{datapack_id:{},conversation_id:{}},required:['datapack_id']}
  const r=doctor(t,({name})=>packed(name==='datapack_list'?[row]:page()),{schema})
  const marker=process.env.MEKO_API_KEY!
  Object.assign(schema.properties,{['reflected_'+marker]:{}})
  const {catalog}=await r.client.doctor()
  assert.ok(!JSON.stringify(catalog).includes(marker))
  assert.equal(r.calls[0].arguments.datapack_id,row.datapack_id)
  assert.equal(Object.hasOwn(r.calls[1].arguments,'datapack_id'),false)
})

test('non-lookup tools keep strict detail, error and quota checks',()=>{
  for(const payload of [{detail:'incomplete',results:[]},{data:{error:'failed'}},
    {memory_extraction_skipped:'quota_exceeded'},{conversation_search_skipped:'quota_exceeded'}]){
    assert.throws(()=>unpack(packed(payload),'conversation_add_message'),Fault)
  }
  assert.throws(()=>unpack(packed({detail:'unknown',results:[]}),'memory_search'),Fault)
  assert.deepEqual(unpack(packed({results:[]}),'memory_search'),{results:[]})
})

test('invalid JSON, ambiguous text, unknown shapes and excessive wrappers fail safely',async t=>{
  let nested:unknown=[row]
  for(let i=0;i<12;i++)nested={result:nested}
  for(const response of [
    {content:[{type:'text',text:'private-unparsed-body'}]},
    {content:[...text([row]).content,...text([row]).content]},
    {structuredContent:{result:'private-unparsed-body'},...text([row])},
    text({datapacks:'private-unparsed-body'}),text({data:null}),text(nested),
    text({datapacks:[row],has_more:'false'}),text({...page(),has_more:true})
  ]){
    const r=doctor(t,()=>response)
    await assert.rejects(r.client.doctor(),err=>{
      assert.ok(err instanceof Fault)
      assert.match(err.message,/datapack_list.*\nTool result shape:/)
      assert.doesNotMatch(err.message,/private-unparsed-body/)
      assert.ok(err.message.length<2048)
      return true
    })
  }
})

test('doctor emits only a bounded shape even for arbitrary keys and echoed values inside JSON text',async t=>{
  const r=doctor(t,()=>{
    const marker=process.env.MEKO_API_KEY!
    return text({data:{datapacks:[{...row,datapack_id:'private-id',description:marker}]},
      [marker]:marker,['Bearer '+marker]:'private-note',request_url:'https://private.invalid/',
      labels:Array(200).fill(marker)})
  })
  await assert.rejects(r.client.doctor(),err=>{
    assert.ok(err instanceof Fault)
    assert.match(err.message,/datapack_list.*absent/)
    assert.ok(!err.message.includes(process.env.MEKO_API_KEY!))
    assert.doesNotMatch(err.message,/Bearer|private-|private\.invalid|example-pack|pack-42|request_url|description|test-session/)
    const shape=JSON.parse(err.message.split('Tool result shape: ')[1])
    assert.equal(shape.content.first.text.json.data.datapacks.first.datapack_name,'string')
    assert.ok(shape.content.first.text.json.otherFields>0)
    return true
  })
})

test('schema, transport, HTTP and RPC failures give the stage without stale tool results',async t=>{
  const blocked=doctor(t,()=>packed([row]),{schema:{properties:{required_input:{}},required:['required_input']}})
  await assert.rejects(blocked.client.doctor(),/datapack_list.*Missing required.*\nTool result shape: unavailable/)
  assert.equal(blocked.calls.length,0)
  for(const failure of [
    ()=>new Response('private-body',{status:403}),
    ()=>Response.json({jsonrpc:'2.0',id:5,error:{code:-32602,message:'private-message'}}),
    ()=>{throw new Error('private-network-info')}
  ]){
    const r=doctor(t,({name})=>name==='datapack_list'?text([row]):failure())
    await assert.rejects(r.client.doctor(),err=>{
      assert.ok(err instanceof Fault)
      assert.match(err.message,/datapack_search.*\nTool result shape: unavailable/)
      assert.doesNotMatch(err.message,/private-|datapack_name/)
      return true
    })
    assert.equal(r.calls.length,2)
  }
})

function cli(scenario:string){
  return spawnSync(process.execPath,['--use-env-proxy','--import','./tests/offline.mjs','--import','./tests/doctor-wire.ts',
    'src/cli.ts','doctor'],{env:{...process.env,RELAY_DOCTOR_TEST_CASE:scenario},encoding:'utf8',timeout:10000})
}

test('CLI with --use-env-proxy prints a sanitized failure shape to stderr and exits 1',()=>{
  const run=cli('failure')
  assert.equal(run.status,1,run.stdout+run.stderr)
  assert.match(run.stderr,/datapack_search.*free_tier_limit_reached/)
  assert.match(run.stderr,/Tool result shape: .*structuredContent.*result.*"error":"string".*"detail":/)
  assert.doesNotMatch(run.stdout,/matched|Tool result shape/)
  assert.doesNotMatch(run.stdout+run.stderr,/Bearer|[0-9a-f]{8}-[0-9a-f]{4}-|private-value|pack-42|example-pack|test-session|\bat .*\.ts:/i)
})

test('CLI with --use-env-proxy keeps the matched catalog on success and omits reply data',()=>{
  const run=cli('success')
  assert.equal(run.status,0,run.stderr)
  const output=JSON.parse(run.stdout.slice(run.stdout.indexOf('{')))
  assert.equal(output.matched,true)
  assert.ok(output.catalog.some((entry:{name:string})=>entry.name==='datapack_search'))
  assert.doesNotMatch(run.stdout+run.stderr,/Tool result shape|Bearer|pack-42|example-pack|[0-9a-f]{8}-[0-9a-f]{4}-/i)
})
