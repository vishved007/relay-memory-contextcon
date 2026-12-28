import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {json,record,type Packet,type Plan} from '../src/core.ts'
import {exportAll} from '../src/report.ts'
import {measure} from '../src/metrics.ts'
import {chooseFix,orderEvidence} from '../src/local-model.ts'
import {setup} from './setup.ts'

async function sample(t:TestContext){
  const h=setup(t),l=await h.finish()
  const s=h.session('auditor')
  const p=await s.get<Packet>(l.packet,'packet')
  const plan=await s.get<Plan>(l.plan!,'plan')
  const stats=await measure(s,l)
  exportAll(h.root,l,p,plan,stats)
  const read=(name:string)=>readFileSync(join(h.root,name),'utf8')
  return {h,l,p,plan,stats,read}
}
test('reviewer re-reads promoted knowledge, and refuses a missing match',async t=>{
  const h=setup(t);await h.pause()
  const call=h.backend.call.bind(h.backend)
  h.backend.call=async (name,args)=>name==='knowledgebase_search'?{results:[]}:call(name,args)
  const {review}=await import('../src/agents/reviewer.ts')
  await assert.rejects(review(h.session('reviewer')),/shared knowledge/)
})
test('generated Markdown and replay contain the same data, clauses and trace IDs',async t=>{
  const {read,l}=await sample(t)
  const html=read('replay.html'),data=json(html.match(/id="trace">([\s\S]*?)<\/script>/)![1])
  assert.deepEqual(data,json(read('trace.json')))
  assert.equal(data.audit,read('audit.md'))
  assert.equal(data.ledger.records.length,l.records.length)
  assert.equal(data.ledger.resume.verified_source,'shared F03 and ledger')
  assert.match(html,/connect-src 'none'/)
  assert.doesNotMatch(html,/<(?:link|img|iframe|script [^>]*src=)|\bfetch\(/i)
  assert.match(data.audit,/Original adapter attempts/)
  assert.deepEqual(data.stats,json(read('metrics.json')))
})
test('serialized data cannot end the embedded JSON block',async t=>{
  const {h,l,p,plan,stats,read}=await sample(t)
  p.ticket.impact='Example </script> & angle text <only>'
  exportAll(h.root,l,p,plan,stats)
  const html=read('replay.html')
  assert.equal(html.match(/<\/script>/g)?.length,2)
  assert.equal(json(html.match(/id="trace">([\s\S]*?)<\/script>/)![1]).packet.ticket.impact,p.ticket.impact)
})
// Unit checks of our generated JavaScript using a tiny in-memory DOM double.
// This does not launch a browser, perform layout, or test a native download.
test('offline view functions navigate all decisions, cite the log, replay, inspect sessions and export audit bytes',async t=>{
  const {read}=await sample(t)
  const html=read('replay.html')
  const els:Record<string,any>={}
  let payload:Blob|undefined, tick:Function|undefined,link=false
  for(const match of html.matchAll(/ id="([^"]+)"/g))els[match[1]]={dataset:{},setAttribute(k:string,v:string){this[k]=v}}
  els.trace.textContent=html.match(/id="trace">([\s\S]*?)<\/script>/)![1]
  const nav={}
  const context:any={document:{
      getElementById:(id:string)=>els[id],querySelector:()=>nav,querySelectorAll:()=>[],
      addEventListener:()=>{},createElement:()=>({click:()=>{link=true}})
    },Blob,URL:{createObjectURL:(b:Blob)=>{payload=b;return 'blob:offline'},revokeObjectURL:()=>{}},
    setTimeout:()=>{},setInterval:(fn:Function)=>{tick=fn;return 1},clearInterval:()=>{}}
  const script=html.match(/<script>([\s\S]*?)<\/script>/)![1]
  runInNewContext(script,context,{timeout:1500})
  assert.match(els.choice.innerHTML,/Map order_ref/)
  context.evidence('L01')
  assert.match(els.evidence.innerHTML,/Attempt 2 returned 422/)
  for(let i=0;i<12;i++)els.next.onclick()
  assert.match(els.choice.innerHTML,/Corrected amount/)
  assert.equal(els.next.disabled,true)
  els.prev.onclick()
  assert.match(els.choice.innerHTML,/Unsupported version/)
  els.play.onclick()
  tick!()
  assert.match(els.choice.innerHTML,/New format/)
  els.play.onclick()
  context.sessions(2)
  assert.match(els.sessions.innerHTML,/Conflict flagged/)
  context.metrics()
  assert.match(els.metrics.innerHTML,/Miss/)
  els.download.onclick()
  assert.equal(link,true)
  assert.equal(await payload!.text(),read('audit.md'))
})
test('local model is optional and cannot supply unverified evidence or a conflicting decision',async t=>{
  const {l}=await sample(t),d=record(l,'D01')
  await assert.rejects(chooseFix(''),/environment/)
  process.env.LLM_API_KEY=crypto.randomUUID()
  process.env.LLM_MODEL='unit-test'
  t.after(()=>{delete process.env.LLM_API_KEY;delete process.env.LLM_MODEL})
  const send=(value:any)=>async()=>Response.json({choices:[{message:{content:JSON.stringify(value)}}]})
  const cited=await chooseFix('input',send({action:'map',citations:['MX-R1','MX-C2']}))
  assert.equal(cited.action,'map')
  await assert.rejects(chooseFix('input',send({action:'retry',citations:[]})),/corroborate/)
  await assert.rejects(orderEvidence(d,send(['invented'])),/Unknown/)
  assert.deepEqual(await orderEvidence(d,send(d.evidence_links)),d.evidence_links)
})
