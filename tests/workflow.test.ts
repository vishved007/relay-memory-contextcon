import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync,rmSync,renameSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {decisions,record,json,sha,validateLedger,type Packet} from '../src/core.ts'
import {Session} from '../src/session.ts'
import {Fixture} from '../src/meko/fixture.ts'
import {build} from '../src/agents/builder.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {check,conflicts,review} from '../src/agents/reviewer.ts'
import {replay} from '../src/agents/policy.ts'
import {measure} from '../src/metrics.ts'
import {setup} from './setup.ts'

test('independent sessions recover a four-delivery prefix using context search first',async t=>{
  const h=setup(t),l=await h.finish()
  assert.deepEqual(l.turns.map(x=>x.role),['intake','builder','reviewer'])
  assert.equal(new Set(l.turns.map(x=>x.session)).size,3)
  for(const x of l.turns.slice(1))assert.equal(x.calls[0].tool,'context_search')
  assert.equal(l.resume?.completed,4)
  assert.equal(l.resume?.next,'E05')
  assert.equal(l.resume?.calls,l.resume?.tools.length)
  assert.ok(l.resume?.wall_ms>=0)
  assert.equal(l.phase,'approved')
  assert.equal(decisions(l).length,13)
  assert.equal(l.redactions['email-match'],1)
  assert.equal(l.checks?.passed,true)
  assert.deepEqual(l.promotions.map(p=>p.id),['F03','V01'])
  assert.ok(conflicts(l))
  assert.equal(record(l,'C01').kind,'contradiction_flag')
  assert.equal(record(l,'F03').supersedes,'F01')
  assert.equal(record(l,'V01').agent_role,'reviewer')
  const db=json(readFileSync(h.backend.file,'utf8'))
  for(const turn of l.turns)assert.deepEqual(db.conversations[turn.conversation!].turns,[{input:turn.input,output:turn.output}])
  const names=Object.values(db.artifacts).map((a:any)=>a.filename)
  assert.ok(names.some(n=>n.endsWith('plan-v1.json'))&&names.some(n=>n.endsWith('plan-v2.json')))
})
test('normal uninterrupted Builder and cold review also work',async t=>{
  const h=setup(t);await h.start()
  const b=await build(h.session('builder'))
  assert.equal(b.phase,'built')
  const final=await review(h.session('reviewer'))
  assert.equal(final.resume?.next,'sign-off')
  assert.equal(final.checks?.verified_prefix,12)
})
test('ledger validates run, role, attribution, cursor and promotion provenance',async t=>{
  const h=setup(t),l=await h.finish()
  const validate=()=>validateLedger(l,h.run,'fixture')
  validate()
  assert.throws(()=>validateLedger(l,'other','fixture'))
  assert.throws(()=>validateLedger(l,h.run,'cloud'))
  l.cursor++;assert.throws(validate);l.cursor--
  l.promotions[1].approver='builder';assert.throws(validate)
})
test('a repeated resume never duplicates decisions or promotions',async t=>{
  const h=setup(t),l=await h.finish(),old=readFileSync(h.backend.file)
  const again=await review(h.session('reviewer'))
  assert.equal(again.rev,l.rev)
  assert.deepEqual(old,readFileSync(h.backend.file))
  await assert.rejects(build(h.session('builder')),/requires/)
  await assert.rejects(h.start(),/already exists/)
})
test('missing prerequisite, failed scope and unsupported tool fail closed',async t=>{
  const h=setup(t)
  await assert.rejects(review(h.session('reviewer')),/No checkpoint/)
  await h.start()
  await assert.rejects(review(h.session('reviewer')),/No Builder/)
  await assert.rejects(h.backend.call('memory_search',{datapack_id:'other'}),/mismatch/)
  await assert.rejects(h.session('auditor').put('invalid',{}),/Role/)
})
test('Builder cannot solve by ignoring an empty context search',async t=>{
  const h=setup(t)
  await h.start()
  const call=h.backend.call.bind(h.backend)
  h.backend.call=async (n,a)=>n==='context_search'?{results:[]}:call(n,a)
  await assert.rejects(build(h.session('builder')),/Context search/)
})
test('Builder refuses a contradictory packet even with high-ranked keywords',async t=>{
  const h=setup(t),v=ticket()
  v.http_status=503
  await intake(h.session('intake'),v)
  await assert.rejects(build(h.session('builder')),/validation/)
})
test('missing knowledge source prevents the fix',async t=>{
  const h=setup(t);await h.start()
  const call=h.backend.call.bind(h.backend)
  h.backend.call=async(n,a)=>n==='knowledgebase_search'?{results:[]}:call(n,a)
  await assert.rejects(build(h.session('builder')),/Knowledge/)
})
test('artifact alteration is detected without reading an output file',async t=>{
  const h=setup(t),l=await h.pause()
  const db=json(readFileSync(h.backend.file,'utf8'))
  db.artifacts[l.packet].content_base64=Buffer.from('{}').toString('base64')
  writeFileSync(h.backend.file,JSON.stringify(db))
  await assert.rejects(review(h.session('reviewer')),/integrity/)
})
test('equal-revision conflicting checkpoint markers stop restore',async t=>{
  const h=setup(t);await h.start()
  await h.backend.call('memory_add',{datapack_id:h.run,text:'RELAYHEAD['+h.run+'] checkpoint 1 '+sha('other')})
  await assert.rejects(h.session('auditor').restore(),/conflict/)
})
test('altering a stored decision or an expected outcome cannot pass replay',async t=>{
  const h=setup(t),l=structuredClone(await h.finish()),p=await h.session('auditor').get<Packet>(l.packet,'packet')
  record(l,'E01').choice='Review'
  assert.throws(()=>replay(l,p),/E01/)
  assert.equal(check(l,p).passed,false)
})
test('failed expected outcome holds sign-off and never promotes a fix',async t=>{
  const h=setup(t);await h.pause()
  const s=h.session('reviewer'),original=s.get.bind(s)
  s.get=async (hash,detail)=>{
    const p:any=await original(hash,detail)
    if(p.expected)p.expected.E12='Quarantine'
    return p
  }
  const result=await review(s)
  assert.equal(result.phase,'blocked')
  assert.ok(!result.records.some(r=>r.id==='V01'))
  assert.deepEqual(result.promotions.map(p=>p.id),['F03'])
})
test('metrics compute both lexical inputs and retain misses across five fixed questions',async t=>{
  const h=setup(t),l=await h.finish(),s=h.session('auditor'),stats=await measure(s,l)
  assert.equal(stats.recall.total,5)
  assert.equal(stats.recall.hits,stats.recall.answers.filter(x=>x.top.includes(x.target)).length)
  assert.equal(s.turn.calls.length,5)
  assert.ok(stats.comparison?.equal_and_correct)
  assert.equal(stats.comparison?.slice,l.turns[1].input_tokens)
  assert.equal(stats.comparison?.baseline_answer.choice,record(l,'D01').choice)
})
test('full CLI kills a real child and produces offline JSON, HTML, Markdown and queryable SQL', {timeout:90000},t=>{
  const h=setup(t),dir=join(h.root,'out','fixture',h.run)
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts',...args,'--run',h.run],{
    env:{...process.env,RELAY_HOME:h.root},encoding:'utf8',timeout:60000})
  const r=cli('demo')
  assert.equal(r.status,0,r.stderr+r.stdout)
  assert.match(r.stdout,/Builder process terminated/)
  assert.match(r.stdout,/Lens rejected/)
  assert.match(r.stdout,/next E05/)
  const get=(f:string)=>readFileSync(join(dir,f),'utf8')
  assert.match(get('audit.md'),/Why this fix/)
  assert.match(get('replay.html'),/D01/)
  assert.doesNotMatch(get('replay.html'),/<!--TRACE-->|desk@example/)
  assert.ok(get('operations.ndjson').trim().split('\n').map(json).some(x=>x.tool==='artifact_put'))
  assert.equal(json(get('metrics.json')).review.decisions,13)
  const db=new DatabaseSync(join(dir,'ledger.sqlite'),{readOnly:true})
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE event='decision'").get()?.n,13)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE event='promotion'").get()?.n,2)
  db.close()
  const before=readFileSync(h.backend.file)
  rmSync(dir,{recursive:true})
  const replayed=cli('audit','--explain','E02')
  assert.equal(replayed.status,0,replayed.stderr)
  assert.match(replayed.stdout,/Skip duplicate/)
  assert.deepEqual(before,readFileSync(h.backend.file))
  assert.ok(existsSync(join(dir,'ledger.sqlite')))
})
test('new Reviewer needs only the context store in a fresh home',async t=>{
  const h=setup(t),second=setup(t)
  await h.pause()
  const dest=new Fixture(second.root,h.run)
  const {mkdirSync}=await import('node:fs')
  mkdirSync(join(second.root,'.relay'))
  renameSync(h.backend.file,dest.file)
  const result=await review(new Session(dest,h.run,'reviewer'))
  assert.equal(result.phase,'approved')
  assert.equal(result.resume?.completed,4)
})

test('cold search requests contain no incident diagnosis and neither agent needs a previous chat',async t=>{
  const h=setup(t),l=await h.finish()
  for(const turn of l.turns.slice(1)){
    assert.equal(turn.calls[0].tool,'context_search')
    assert.doesNotMatch(turn.calls[0].detail,/order_ref|order_id|422|5xx|MX-C2|MX-R1/i)
    const firstWrite=turn.calls.findIndex(c=>c.tool==='conversation_create')
    assert.ok(firstWrite>0)
  }
  assert.match(l.turns[1].input,/order_ref/)
  assert.match(l.turns[1].input,/422/)
})
