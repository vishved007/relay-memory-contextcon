import {ensure,record,tokens,type Packet,type Plan} from '../core.ts'
import {tag} from '../meko/backend.ts'
import {prompts,type Session} from '../session.ts'
import {evaluate} from '../lens/evaluator.ts'
import {book,choose,choice,classify,query,retry,type Book} from './policy.ts'

export async function processUntil(s:Session,p:Packet,state:Book,limit:number) {
  const l=s.ledger
  for(const item of p.events.slice(l.cursor,limit)) {
    const d=classify(item.event,p.orders,state)
    await s.add({id:item.id,kind:'decision',title:item.title,confidence:'inferred',input:item.event,rule:d.rule,
      body:item.event.event_id+' · '+d.resolved,choice:d.choice,alternatives:d.alternatives,reason:d.reason,
      evidence_links:['D01',d.rule,'packet-v1/'+item.id]})
    l.cursor++
  }
}
export function hasEvidence(p:Packet) {
  const t=p.ticket
  return p.log?.id==='L01'&&p.log.event_id===t.sample.event_id&&p.log.attempts?.length>=2&&
    p.log.attempts.every((a:{http:number,missing:string})=>a.http===t.http_status&&a.missing===t.missing_field)&&
    t.http_status===422&&t.missing_field==='order_id'&&t.sample.version===2&&
    t.market==='X'&&t.sample.market==='X'&&!!t.sample.order_ref&&!t.sample.order_id&&
    t.observed.includes('422')&&t.observed.includes('order_ref')&&p.contract.includes('[MX-C2]')&&p.runbook.includes('[MX-R1]')
}
export async function build(s:Session,interrupt=false,localModel=false){
  const run=s.ledger.run
  const recalled=await s.search('context_search',run+' '+query,10)
  const l=await s.restore()
  ensure(l.phase==='intake','Builder requires a new Intake checkpoint.')
  const valid=recalled.filter(h=>['F01','S01','P01','Q01','F02'].includes(tag(h.text,run))||(!h.text.includes('RM[')&&/\[MX-[RC]\d\]/.test(h.text)))
  const slice=valid.map(h=>h.text).join('\n')
  const picked=choose(slice)
  ensure(valid.some(h=>tag(h.text,run)==='F01')&&picked.choice===choice,'Context search lacked the governing evidence. Check indexing before retrying.')
  await s.begin(slice)
  const kb=await s.search('knowledgebase_search','MX-C2 order_ref version 2 MX-R1 retry only 5xx',6)
  const sources=kb.map(x=>x.text).join('\n')
  ensure(sources.includes('[MX-C2]')&&sources.includes('[MX-R1]'),'Knowledge sources missing. Check indexing.')
  const p=await s.get<Packet>(l.packet,'packet v1')
  ensure(evaluate(p.ticket).ok && hasEvidence(p) && slice.includes(record(l,'F01').body),'Incident evidence failed validation.')
  const corroborated=localModel?await s.corroborate(slice):null
  const full=JSON.stringify({ticket:p.ticket,log:p.log})+'\n'+p.contract+'\n'+p.runbook
  const baseline=choose(full)
  l.comparison={corroborated,method:'Unicode lexical tokens',baseline:tokens(prompts.builder+'\n'+full).length,
    slice:s.turn.input_tokens,baseline_answer:baseline,slice_answer:picked,expected:p.expected.D01,
    equal_and_correct:[baseline,picked].every(x=>x.choice===p.expected.D01&&x.citations.join(',')==='MX-C2,MX-R1'),
    selected:valid.map(h=>({ref:tag(h.text,run)||h.text.match(/\[MX-[CR]\d\]/)?.[0],score:h.score}))}
  await s.add({id:'F03',kind:'fact',title:'The v2 sample confirms a field mismatch',body:record(l,'F01').body,
    confidence:'verified',evidence_links:['F01','MX-C2','ticket.sample','L01'],supersedes:'F01'})
  await s.add({id:'X01',kind:'dead_end',title:'Identical retries ruled out',body:'F02 suggested a timeout.',
    choice:'Stop automatic retries for this rejection',alternatives:[retry],reason:'The parser rejects the same field on every attempt. A 422 is outside the retry rule.',
    evidence_links:['F01','MX-R1','L01'],confidence:'verified'})
  await s.add({id:'D01',kind:'decision',title:'Why change the mapping?',body:'Fix the mismatch at the webhook boundary.',
    choice:picked.choice,alternatives:[retry,'Accept a missing order reference'],
    reason:'The gateway sent the order number as order_ref. The receiver looked for order_id and rejected it with HTTP 422. Sending the same message again cannot supply that missing field.',
    rule:'MX-C2',input:{http_status:p.ticket.http_status,missing:p.ticket.missing_field,sample:p.ticket.sample},
    evidence_links:['F01','F03','MX-C2','MX-R1','X01','L01'],confidence:'inferred'})
  const plan:Plan={version:1,decision:'D01',choice:picked.choice,scope:'Market X only',rollback:p.ticket.rollback,
    steps:['Map v2 at the boundary. Keep v1 unchanged.','Check amounts and reject conflicting references.',
      'Replay in order, remembering accepted event IDs.','Require independent review before sharing the fix.']}
  l.plan=await s.put(run+'-plan-v1.json',plan)
  if(s.store.mode==='fixture')await s.promote('F03','Builder checked the contract, status and captured payload.')
  await processUntil(s,p,book(),interrupt?4:p.events.length)
  l.phase=interrupt?'paused':'built'
  await s.finish('D01: '+picked.choice+'. X01: repeating a 422 cannot add a field. Processed '+l.cursor+'/'+p.events.length+' deliveries. Review pending.')
  return l
}
