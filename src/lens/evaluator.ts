import type {Ticket} from '../core.ts'

const fields=['title','market','owner','impact','observed','expected','evidence','rollback','open_question','earlier_claim','missing_field'] as const
export function evaluate(ticket:Ticket) {
  const missing:string[]=[]
  for(const k of fields) {
    const v=ticket?.[k]
    if(typeof v!=='string'||/^(?:tbd|unknown|none|n\/?a|\?|\[redacted\/[^\]]+\])?$/i.test(v.trim())) missing.push(k)
  }
  if(!Number.isInteger(ticket?.http_status)||ticket.http_status<100||ticket.http_status>599) missing.push('http_status')
  if(!ticket?.sample || typeof ticket.sample!=='object'||!ticket.sample.event_id||!ticket.sample.version) missing.push('sample')
  return {ok:missing.length===0, missing}
}
