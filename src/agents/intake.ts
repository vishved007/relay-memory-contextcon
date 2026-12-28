import {ensure,fixture,json,type Packet,type Ticket} from '../core.ts'
import {evaluate} from '../lens/evaluator.ts'
import {clean} from '../redact.ts'
import type {Session} from '../session.ts'

export function ticket(incomplete=false):Ticket{
  const t=json(fixture('ticket.json'))
  if(incomplete){delete t.impact;delete t.rollback}
  return t
}
export async function intake(s:Session,source:Ticket) {
  const l=s.ledger
  const t=clean(source,l.redactions)
  const gate=evaluate(t)
  ensure(gate.ok,'Lens rejected before sharing. Missing: '+gate.missing.join(', ')+'.')
  const packet:Packet=clean({
    ticket:t,log:json(fixture('adapter-log.json')),contract:fixture('contract.md'),runbook:fixture('runbook.md'),
    ...json(fixture('deliveries.json')),expected:json(fixture('expected.json'))
  },l.redactions)
  ensure(!await s.latest(),'Run already exists. Choose a fresh --run ID.')
  await s.begin(JSON.stringify(t))
  await s.document('contract.md',packet.contract)
  await s.document('runbook.md',packet.runbook)
  l.packet=await s.put(l.run+'-packet-v1.json',packet)
  await s.add({id:'P01',kind:'handoff_packet',title:t.title,body:t.impact+' '+t.expected+' Rollback: '+t.rollback,
    confidence:'stated',evidence_links:['ticket','packet-v1']})
  await s.add({id:'F01',kind:'fact',title:'Market '+t.market+' observation',body:t.observed,
    confidence:'stated',evidence_links:['ticket.sample','L01']})
  await s.add({id:'F02',kind:'fact',title:'Earlier hypothesis',body:t.earlier_claim,confidence:'inferred',evidence_links:['ticket.earlier_claim']})
  await s.add({id:'Q01',kind:'open_question',title:'Replay safety',body:t.open_question,confidence:'stated',evidence_links:['P01']})
  const clause=(doc:string,key:string)=>doc.split('\n').find(x=>x.startsWith('['+key+']'))!.split('. ')[0]+'.'
  await s.add({id:'S01',kind:'standard',title:'Governing rules',body:clause(packet.contract,'MX-C2')+' '+clause(packet.runbook,'MX-R1'),
    confidence:'stated',evidence_links:['MX-C2','MX-R1']})
  await s.finish('Lens passed. P01 records impact and rollback. F01 is observed. F02 is a hypothesis. Q01 remains open. S01 links both sources.')
  return l
}
