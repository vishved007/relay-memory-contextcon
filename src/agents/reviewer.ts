import {ensure,decisions,record,ms,iso,type Ledger,type Packet,type Plan} from '../core.ts'
import type {Session} from '../session.ts'
import {evaluate} from '../lens/evaluator.ts'
import {hasEvidence,processUntil} from './builder.ts'
import {replay,explain} from './policy.ts'

export function conflicts(l:Ledger) {
  return /tim(?:e|ing)[ -]?out/i.test(record(l,'F02').body)&&/422/.test(record(l,'F03').body)
}
export function check(l:Ledger,p:Packet) {
  const found=decisions(l)
  const mismatches=found.filter(d=>p.expected[d.id]!==d.choice).map(d=>d.id)
  const ids=new Set(found.map(d=>d.id))
  for(const id of Object.keys(p.expected))if(!ids.has(id))mismatches.push(id)
  return {passed:mismatches.length===0&&found.length===p.events.length+1&&l.cursor===p.events.length,
    decisions:found.length,mismatches}
}
export async function review(s:Session) {
  const recall=await s.search('context_search','RM['+s.ledger.run+'/D01] decision why fix alternative checkpoint',10)
  const l=await s.restore()
  if(['approved','blocked'].includes(l.phase))return l
  ensure(['paused','built'].includes(l.phase)&&l.plan,'No Builder plan to resume.')
  const p=await s.get<Packet>(l.packet,'packet v1')
  const plan=await s.get<Plan>(l.plan,'plan v1')
  const d=record(l,'D01')
  ensure(evaluate(p.ticket).ok&&hasEvidence(p)&&plan.decision===d.id&&plan.choice===d.choice&&
    plan.rollback===p.ticket.rollback,'Packet or plan failed the Reviewer gate.')
  const match=recall.some(h=>h.text.includes('RM['+l.run+'/D01]')&&h.text.includes(d.choice!))
  ensure(match,'Could not corroborate D01 in context search. Check indexing.')
  const promoted=l.promotions.some(row=>row.id==='F03')
  if(promoted) {
    const shared=await s.search('knowledgebase_search','RM['+l.run+'/F03] verified observation',6)
    ensure(shared.some(h=>h.text.includes('RM['+l.run+'/F03]')&&h.text.includes(record(l,'F03').body)),
      'The promoted observation was not recovered from shared knowledge. Check indexing.')
  }
  const state=replay(l,p)
  const prefix=l.cursor
  l.resume={at:iso(),verified_source:promoted?'shared F03 and ledger':'ledger only',from:l.phase,next:p.events[prefix]?.id??'sign-off',completed:prefix,
    wall_ms:ms(s.start),calls:s.turn.calls.length,tools:s.turn.calls.map(c=>c.tool),session:s.turn.session}
  await s.begin('Resume '+l.run+' from '+prefix+' committed deliveries. '+explain(d))
  if(conflicts(l))await s.add({id:'C01',kind:'contradiction_flag',title:'Timeout claim conflicts with captured response',
    body:'F02 is a hypothesis. F03 confirms a 422 schema rejection. Use the observed rejection for this incident.',
    confidence:'verified',evidence_links:['F02','F03']})
  await processUntil(s,p,state,p.events.length)
  const replayed=replay(l,p)
  l.checks={...check(l,p),orders_paid:[...replayed.paid],verified_prefix:prefix}
  l.phase=l.checks.passed?'approved':'blocked'
  if(l.checks.passed){
    await s.add({id:'V01',kind:'verified_fix',title:'Synthetic replay signed off',body:d.choice+'. All '+l.cursor+
      ' simulated deliveries matched the fixture. '+replayed.paid.size+' distinct orders were marked paid in memory. No release authorized.',
      confidence:'verified',evidence_links:['D01','Q01',...p.events.map(e=>e.id)]})
    await s.add({id:'S02',kind:'standard',title:'Check the payload before retrying',body:'For a 422, compare the sender and receiver fields before considering a replay. Keep the event ID stable.',
      confidence:'verified',evidence_links:['V01','MX-R1','MX-R3']})
    if(s.store.mode==='fixture')await s.promote('V01','Reviewer matched all decisions and replayed the saved prefix.')
  }
  l.plan=await s.put(l.run+'-plan-v2.json',{...plan,version:2,review:l.phase,checks:l.checks,prior:l.plan})
  await s.finish(explain(d)+'\nSynthetic review: '+l.phase+'. Resumed after '+prefix+' deliveries. '+(l.checks.passed?'V01 resolves Q01.':'Hold the fix.'))
  return l
}
