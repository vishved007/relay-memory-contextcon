import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {append,emptyLedger,record,validateRun,validateTrace,fixture,json,sha,type Trace} from '../src/core.ts'
import {evaluate} from '../src/lens/evaluator.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {clean,assertSanitized} from '../src/redact.ts'
import {book,choose,classify,choice} from '../src/agents/policy.ts'
import {mayPromote} from '../src/session.ts'
import {setup} from './setup.ts'

test('test harness denies fetch before any request',()=>{
  assert.throws(()=>fetch('about:blank'),/Network disabled/)
})
test('complete synthetic ticket passes',()=>assert.deepEqual(evaluate(ticket()),{ok:true,missing:[]}))
test('incomplete ticket identifies both required fields',()=>assert.deepEqual(evaluate(ticket(true)).missing,['impact','rollback']))
test('placeholder impact and blank owner fail closed',()=>{
  const t=ticket();t.impact=' TBD ';t.owner=' '
  assert.deepEqual(evaluate(t).missing,['owner','impact'])
})
test('Lens rejection performs zero backend operations',async t=>{
  const {session,backend}=setup(t),s=session('intake')
  await assert.rejects(intake(s,ticket(true)),/impact, rollback/)
  assert.equal(s.turn.calls.length,0)
  assert.equal(existsSync(backend.file),false)
})
test('redacts names on the deny-list, nested fields, phones and synthetic email',()=>{
  const counts={}
  const result=clean({text:['Infosys PUMA','desk@example.invalid','+91 800 222 0044'],email:'removed'},counts)
  assert.ok(!/Infosys|PUMA|example|0044|removed/.test(JSON.stringify(result)))
  assert.equal(Object.values(counts).length,4)
  assertSanitized(result)
})
test('assignment, credential pattern and authorization never reach storage',async t=>{
  const {session,backend}=setup(t),v=ticket()
  const marker=crypto.randomUUID()
  v.contact='api_key='+marker+' Bearer '+marker+' '+'mko_'+'tkn_'+marker
  const l=await intake(session('intake'),v)
  assert.equal(l.redactions.assignment,1)
  assert.equal(l.redactions.credential,1)
  const raw=readFileSync(backend.file,'utf8')
  assert.ok(!raw.includes(marker))
  for(const v of Object.values(json(raw).artifacts) as any[])assert.ok(!Buffer.from(v.content_base64,'base64').toString().includes(marker))
})
test('unsafe free text fails the final sink check',()=>{
  assert.throws(()=>assertSanitized('a@example.invalid'),/Unsafe/)
  assert.throws(()=>clean(JSON.parse('{"__proto__":"no"}')),/Unsafe/)
})
test('run namespace rejects paths and empty or long identifiers',()=>{
  for(const id of ['','..','/x','aa/x','a'.repeat(41),'A','x?'])assert.throws(()=>validateRun(id))
})
test('schema requires attribution, nonempty evidence, reason and a distinct alternative',async t=>{
  const l=await setup(t).pause(),d=record(l,'D01')
  for(const edit of [{session_id:''},{confidence:'maybe'},{evidence_links:[]},{reason:''},{alternatives:[]},
    {kind:'other'},{alternatives:[d.choice]},{supersedes:undefined}])assert.throws(()=>validateTrace({...d,...edit} as Trace))
})
test('append-only trace preserves originals, permits supersession once',async t=>{
  const l=await setup(t).pause()
  const d=record(l,'D01'),x=record(l,'X01')
  for(const r of [d,x])assert.throws(()=>append(l,{...r,body:'replacement'}),/append-only/)
  append(l,{...d,id:'D02',supersedes:'D01'})
  assert.throws(()=>append(l,{...d,id:'D03',supersedes:'D01'}))
  assert.throws(()=>append(l,{...x,id:'X02',supersedes:'D02'}))
  assert.equal(record(l,'D01').choice,choice)
  assert.throws(()=>append(emptyLedger('elsewhere','fixture'),d))
})
test('Builder can only promote the checked fact and cannot approve a fix',async t=>{
  const l=await setup(t).finish()
  l.promotions=[]
  assert.equal(mayPromote(l,'builder','F03'),true)
  for(const id of ['F02','F01','D01','V01','X01'])assert.equal(mayPromote(l,'builder',id),false)
  assert.equal(mayPromote(l,'reviewer','V01'),true)
  assert.equal(mayPromote(l,'human','V01'),true)
  l.phase='blocked'
  assert.equal(mayPromote(l,'reviewer','V01'),false)
  assert.equal(mayPromote(l,'human','V01'),false)
})
test('scripted model abstains on an incomplete context or wrong rejection code',()=>{
  const text=ticket().observed+' Market X '+fixture('runbook.md')+fixture('contract.md')
  assert.equal(choose(text).choice,choice)
  assert.notEqual(choose('').choice,choice)
  assert.notEqual(choose(text.replace('HTTP 422','HTTP 503')).choice,choice)
  assert.notEqual(choose(text.replace('MX-C2','unknown')).choice,choice)
})
test('all twelve actual classifications match independently stored expectations',()=>{
  const {orders,events}=json(fixture('deliveries.json')),expected=json(fixture('expected.json')),state=book()
  for(const e of events)assert.equal(classify(e.event,orders,state).choice,expected[e.id])
  assert.equal(state.paid.size,3)
  assert.equal(state.accepted.size,3)
})
test('invalid amount, wrong market, malformed reference and wrong type never mutate state',()=>{
  const state=book()
  for(const patch of [{market:'Y'},{order_ref:''},{type:'other'},{version:3},{event_id:0},{amount_minor:0},
    {amount_minor:-1},{amount_minor:1.5},{amount_minor:Infinity},{amount_minor:'2800'}]){
    assert.equal(classify({...ticket().sample,...patch},{'MX-41':2800},state).choice,'Quarantine')
  }
  assert.equal(state.paid.size,0)
  assert.equal(state.accepted.size,0)
})
test('order-independent field order, conflicting payload and distinct delivery ID',()=>{
  const state=book(),event=ticket().sample,orders={'MX-41':2800}
  const apply=(v:any)=>classify(v,orders,state).choice
  assert.equal(apply(event),'Apply')
  assert.equal(apply(Object.fromEntries(Object.entries(event).reverse())),'Skip duplicate')
  assert.equal(apply({...event,amount_minor:2}),'Quarantine')
  assert.equal(apply({...event,event_id:'new'}),'Review')
  assert.equal(state.paid.size,1)
})
