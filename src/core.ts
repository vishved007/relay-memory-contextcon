import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const PROJECT = 'relay-memory'
export const OFFLINE = 'OFFLINE MOCK · Synthetic fixture · Rehearsal only. Does not satisfy the Meko requirement.'
export type Mode = 'fixture' | 'local' | 'cloud'
export type Role = 'intake' | 'builder' | 'reviewer' | 'human' | 'auditor'
export type Phase = 'intake' | 'paused' | 'built' | 'approved' | 'blocked'
export const kinds = ['handoff_packet','fact','decision','dead_end','open_question','verified_fix','standard','contradiction_flag'] as const
export type Kind = typeof kinds[number]
export type Data = Record<string,any>
export type Ticket = {
  title:string, market:string, impact:string, owner:string, expected:string, observed:string,
  evidence:string, rollback:string, open_question:string, earlier_claim:string,
  sample:Data, http_status:number, missing_field:string, contact?:string
}
export type Delivery = {id:string, title:string, event:Data}
export type Packet = {ticket:Ticket, log:Data, contract:string, runbook:string, orders:Record<string,number>,
  events:Delivery[], expected:Record<string,string>}
export type Plan = {version:number, decision:string, choice:string, scope:string, rollback:string, steps:string[]}
export type Trace = {
  id:string, project_id:string, handoff_id:string, agent_role:Role, session_id:string,
  created_at:string, kind:Kind, title:string, body:string, evidence_links:string[],
  confidence:'stated'|'inferred'|'verified', supersedes:string|null,
  choice?:string, alternatives?:string[], reason?:string, input?:Data, rule?:string
}
export type Call = {tool:string, detail:string, ms:number, ok:boolean, hits?:string[]}
export type Turn = {role:Role, session:string, at:string, input:string, output:string, calls:Call[],
  input_tokens:number, output_tokens:number, conversation?:string, duration_ms:number}
export type Promotion = {id:string, approver:Role, session:string, reason:string, at:string}
export type Ledger = {
  version:1, run:string, backend:Mode, project:string, rev:number, phase:Phase, previous:string|null,
  packet:string, plan?:string, records:Trace[], turns:Turn[], ids:Record<string,string>,
  promotions:Promotion[], cursor:number, notes:string[], redactions:Record<string,number>,
  comparison?:Data, resume?:Data, checks?:Data, metrics?:Data
}
export class Fault extends Error {}
export function ensure(ok:unknown, message:string): asserts ok { if (!ok) throw new Fault(message) }
export const sha = (content:string|Buffer) => createHash('sha256').update(content).digest('hex')
export const iso = () => new Date().toISOString()
export const ms = (start:number) => +Math.max(0,performance.now()-start).toFixed(3)
export const tokens = (s:string) => s.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
export const fixture = (name:string) => readFileSync(new URL('../fixtures/'+name, import.meta.url),'utf8')
export function json(text:string):any {
  try { return JSON.parse(text) } catch { throw new Fault('Invalid JSON. Check the input format.') }
}
export function validateRun(id:string) {
  ensure(/^[a-z][a-z0-9-]{0,39}$/.test(id),'Run IDs need 1–40 lower-case letters, digits or hyphens, starting with a letter.')
  return id
}
export function emptyLedger(run:string, backend:Mode): Ledger {
  return {version:1,run:validateRun(run),backend,project:PROJECT,rev:0,phase:'intake',previous:null,
    packet:'',records:[],turns:[],ids:{},promotions:[],cursor:0,notes:[],redactions:{}}
}
export const decisions = (l:Ledger) => l.records.filter(r=>r.kind==='decision')
export function record(l:Ledger,id:string) {
  const r=l.records.find(x=>x.id===id)
  ensure(r,'Trace record missing: '+id)
  return r
}
export function validateTrace(r:Trace) {
  const nonempty=(x:unknown)=>typeof x==='string' && x.trim().length>0
  ensure(r && /^[A-Z]\d{2}$/.test(r.id) && r.project_id===PROJECT && nonempty(r.handoff_id) &&
    ['intake','builder','reviewer','human'].includes(r.agent_role) && nonempty(r.session_id) &&
    Number.isFinite(Date.parse(r.created_at)) && kinds.includes(r.kind) && nonempty(r.title) &&
    nonempty(r.body) && Array.isArray(r.evidence_links) && r.evidence_links.length>0 &&
    r.evidence_links.every(nonempty) && ['stated','inferred','verified'].includes(r.confidence) &&
    (r.supersedes===null || nonempty(r.supersedes)), 'Invalid trace schema.')
  if (['decision','dead_end'].includes(r.kind)) ensure(nonempty(r.choice)&&nonempty(r.reason) &&
    Array.isArray(r.alternatives) && r.alternatives.length>0 && r.alternatives.every(nonempty) &&
    !r.alternatives.includes(r.choice!), 'Missing choice, alternative or rationale.')
}
export function append(l:Ledger,r:Trace) {
  validateTrace(r)
  ensure(r.handoff_id===l.run&&!l.records.some(x=>x.id===r.id),'Trace is append-only. Use a new ID.')
  if(r.supersedes) ensure(record(l,r.supersedes).kind===r.kind &&
    !l.records.some(x=>x.supersedes===r.supersedes),'Supersession requires a current record of the same kind.')
  l.records.push(Object.freeze(r))
}
export function validateLedger(l:Ledger,run:string,mode:Mode) {
  ensure(l?.version===1&&l.run===run&&l.project===PROJECT&&l.backend===mode &&
    ['intake','paused','built','approved','blocked'].includes(l.phase) && Number.isInteger(l.rev) &&
    Array.isArray(l.records)&&Array.isArray(l.turns)&&Number.isInteger(l.cursor)&&l.cursor>=0,
    'Checkpoint scope or structure mismatch.')
  const scratch=emptyLedger(run,mode)
  for(const r of l.records) {
    append(scratch,r)
    ensure(l.ids[r.id] && l.turns.some(t=>t.session===r.session_id&&t.role===r.agent_role),'Missing memory or turn reference.')
  }
  ensure(l.cursor===decisions(l).filter(r=>r.id.startsWith('E')).length,'Invalid checkpoint cursor.')
  ensure(new Set(l.promotions.map(p=>p.id)).size===l.promotions.length,'Duplicate promotion.')
  for (const p of l.promotions) {
    const target=record(l,p.id)
    ensure(target.confidence==='verified' && (p.approver==='human'||(p.approver==='reviewer'&&target.kind==='verified_fix')||
      (p.approver==='builder'&&target.kind==='fact')), 'Invalid approval.')
  }
}
