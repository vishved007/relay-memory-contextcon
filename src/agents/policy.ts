import {ensure,record,tokens,type Data,type Packet,type Ledger,type Trace} from '../core.ts'

export const choice='Map order_ref to order_id for Market X v2'
export const retry='Increase delivery retries'
export const query='Market X webhook observation governing rules incident evidence earlier hypothesis replay safety'
export function choose(context:string) {
  // Deterministic lexical policy. Abstention is a valid result on inadequate context.
  const text=tokens(context.toLowerCase()).join(' ')
  const cites=['mx - c2','mx - r1'].filter(key=>text.includes(key))
  const mismatch=text.includes('http 422')&&text.includes('requires order_id')&&text.includes('version 2 uses order_ref')
  const ok=cites.length===2 && mismatch && text.includes('retry only 5xx') && text.includes('market x')
  return {choice:ok?choice:'Hold for more evidence',citations:cites.map(s=>s.replaceAll(' ','').toUpperCase())}
}

export type Book={accepted:Map<string,string>,paid:Set<string>}
export function book():Book{return {accepted:new Map(),paid:new Set()}}
export function classify(input:Data,orders:Record<string,number>,state:Book){
  const v=input.version
  const ref=v===2?input.order_ref:input.order_id
  const result=(action:string,rule:string,why:string)=>({
    choice:action,rule,reason:why,
    alternatives:action==='Apply'?['Hold for manual review']:['Apply'],
    resolved:typeof ref==='string'?ref:'Unresolved'
  })
  if(input.market!=='X'||![1,2].includes(v)||input.type!=='payment.capture')
    return result('Quarantine','MX-R4','The market, version or event type falls outside the adapter contract.')
  if(typeof input.event_id!=='string'||!input.event_id.trim()||typeof ref!=='string'||!ref.trim())
    return result('Quarantine','MX-C2','A required event ID or version-specific order reference is missing.')
  if(input.order_ref!==undefined&&input.order_id!==undefined&&input.order_id!==input.order_ref)
    return result('Quarantine','MX-R2','The two references disagreed. Choosing either could pay the wrong order.')
  const fingerprint=JSON.stringify(Object.keys(input).sort().map(k=>[k,input[k]]))
  const previous=state.accepted.get(input.event_id)
  if(previous)return previous===fingerprint?
    result('Skip duplicate','MX-R3','This duplicate delivery has the same event ID and fields as an accepted capture.'):
    result('Quarantine','MX-R3','An accepted event ID returned with different fields. Preserve the original settlement.')
  if(!Object.hasOwn(orders,ref))return result('Review','MX-R4','The order is unknown. A payment alone cannot create an order.')
  if(input.status!=='settled')return result('Review','MX-R4','A pending or unconfirmed capture is not evidence of settlement.')
  if(!Number.isSafeInteger(input.amount_minor)||input.amount_minor<=0||input.amount_minor!==orders[ref])
    return result('Quarantine','MX-R2','The amount in minor units does not match the order. Do not convert it again.')
  if(state.paid.has(ref))return result('Review','MX-R3','The order is already settled under another event ID.')
  state.accepted.set(input.event_id,fingerprint)
  state.paid.add(ref)
  return result('Apply','MX-C2',v===1?'Version 1 keeps its original order_id. The amount matches and the order is unpaid.':
    'The v2 reference identifies an unpaid order and the amount matches. No accepted event uses this ID.')
}
export function verifyPlan(l:Ledger,p:Packet) {
  const d=record(l,'D01')
  ensure(d.choice===choice&&d.alternatives?.includes(retry)&&d.evidence_links.includes('F01')&&
    d.evidence_links.includes('MX-C2')&&d.evidence_links.includes('MX-R1')&&p.expected.D01===d.choice,
    'Fix decision does not match the policy and evidence.')
}
export function replay(l:Ledger,p:Packet){
  verifyPlan(l,p)
  const state=book()
  ensure(l.cursor<=p.events.length,'More decisions than deliveries.')
  for(const e of p.events.slice(0,l.cursor)){
    const d=record(l,e.id),expected=classify(e.event,p.orders,state)
    ensure(d.kind==='decision'&&JSON.stringify(d.input)===JSON.stringify(e.event)&&d.choice===expected.choice&&
      d.reason===expected.reason&&d.rule===expected.rule&&d.evidence_links.includes(expected.rule)&&
      JSON.stringify(d.alternatives)===JSON.stringify(expected.alternatives),'Replay disagrees at '+e.id+'.')
  }
  return state
}
export function explain(r:Trace) {
  ensure(r.kind==='decision'||r.kind==='dead_end','Choose a decision or dead end.')
  return [r.id+' · '+r.title,r.choice,r.reason,'Alternative considered: '+r.alternatives!.join(' / '),
    'Evidence: '+r.evidence_links.join(' · ')].join('\n')
}
