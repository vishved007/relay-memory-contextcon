import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {ensure,record,decisions,OFFLINE,type Ledger,type Packet,type Plan,type Data} from './core.ts'
import {mirror} from './ledger/mirror.ts'
import {assertSanitized} from './redact.ts'

export const modeLabel=(l:Ledger)=>l.backend==='fixture'?OFFLINE:'Meko '+l.backend+' · scripted model · synthetic only'
const row=(...args:unknown[])=>'| '+args.map(x=>String(x).replaceAll('|','\\|').replace(/[\r\n]+/g,' ')).join(' | ')+' |'
export function auditMarkdown(l:Ledger,p:Packet,plan:Plan,stats?:Data) {
  const d=record(l,'D01'),c=l.comparison!,review=l.checks
  const lines=[
    '# Relay Memory · decision audit', '', '**'+modeLabel(l)+'**','',
    'Run \u0060'+l.run+'\u0060 · revision '+l.rev+' · '+l.phase+' · '+decisions(l).length+' decisions. No real orders changed.','',
    '## Why this fix?', '', '**'+d.choice+'**', '', d.reason!, '',
    'The rejected option was to increase retries. '+record(l,'X01').reason, '',
    'Original adapter attempts for '+p.log.event_id+' — '+p.log.attempts.map((a:Data)=>a.attempt+' returned '+a.http+' (missing '+a.missing+')').join(', ')+'.', '',
    'Evidence runs from the ticket through '+d.evidence_links.join(', ')+'.',
    '', '## Incident and recovery', '',p.ticket.title+'. '+p.ticket.impact,'', 'Rollback — '+plan.rollback, '',
    l.resume?'A cold Reviewer replayed '+l.resume.completed+' saved deliveries. Next step was '+l.resume.next+
      '. Reconstruction took '+l.resume.wall_ms+' ms and '+l.resume.calls+' backend operations.':'Reviewer has not yet run.','',
    l.records.find(r=>r.id==='C01')?.body??'No contradiction flag on this revision.', '',
    review?'Matched reference policy — '+(review.passed?'yes':'no, check '+review.mismatches.join(', '))+
      '. Simulated orders marked paid — '+review.orders_paid.join(', ')+'.':'Sign-off pending.', '',
    '## Decision register','',row('ID','Role','Input','Outcome','Why','Alternative','Evidence'),row('---','---','---','---','---','---','---'),
    ...decisions(l).map(r=>row(r.id,r.agent_role,r.title,r.choice,r.reason,r.alternatives?.join(' or '),r.evidence_links.join(', '))),
    '','## Handoff and shared learning','',
    ...l.records.filter(r=>r.kind!=='decision').map(r=>'- **'+r.id+' · '+r.title+'** ('+r.confidence+') — '+r.body+' ['+r.evidence_links.join(', ')+']'+(r.supersedes?' Supersedes '+r.supersedes+'.':'')),
    '','### Promotions','',...(l.promotions.length?l.promotions.map(p=>'- '+p.at+' · '+p.approver+' · '+p.id+' — '+p.reason):['No confirmed promotions.']),
    '', '### Source clauses','',p.contract,p.runbook,
    '## Measurements','',
    'Builder prompt, '+c.method.toLowerCase()+' — full '+c.baseline+', retrieved '+c.slice+
      '. Same expected answer and citations — '+(c.equal_and_correct?'yes':'no')+'. No model billing tokens measured.',
    '',...(stats?['Results in the first three returns — '+stats.recall.hits+'/'+stats.recall.total+'.','',
      ...stats.recall.answers.map((a:Data)=>'- '+a.query+' Expected '+a.target+'. Returned '+a.top.join(', ')+'. '+(a.hit?'Hit.':'Miss.'))]:['Run metrics for retrieval results.']),
    '', '## Sessions and operations','',
    'Redaction matches before sharing — '+Object.entries(l.redactions).map(([k,v])=>k+' × '+v).join(', ')+'.',
    '', 'Turns count lexical input and output units. The separate operations journal includes checkpoint storage and read-only inspections.',
    ...l.turns.flatMap(t=>['','### '+t.role+' · '+t.session,'',t.output,'',
      t.at+' · '+t.duration_ms+' ms · '+t.input_tokens+' in / '+t.output_tokens+' out','',
      row('Operation','Target or query','Returned references','ms'),row('---','---','---','---'),
      ...t.calls.map(x=>row(x.tool,x.detail,x.hits?.join(', ')??'',x.ms))]),
    '', '## Artifact references','', '- Packet v1 \u0060'+l.packet+'\u0060','- Plan v'+plan.version+' \u0060'+l.plan+'\u0060',
    '- Previous checkpoint \u0060'+l.previous+'\u0060',''
  ]
  return lines.join('\n')
}
export function exportAll(dir:string,l:Ledger,p:Packet,plan:Plan,stats?:Data) {
  mkdirSync(dir,{recursive:true})
  const audit=auditMarkdown(l,p,plan,stats)
  const data={ledger:l,packet:p,plan,stats,audit,label:modeLabel(l)}
  assertSanitized(data)
  const rows=mirror(join(dir,'ledger.sqlite'),l)
  ensure(rows.length===decisions(l).length,'SQLite decision count mismatch.')
  const save=(name:string,text:string)=>writeFileSync(join(dir,name),text)
  save('audit.md',audit)
  save('trace.json',JSON.stringify(data,null,2)+'\n')
  if(stats)save('metrics.json',JSON.stringify(stats,null,2)+'\n')
  const page=readFileSync(new URL('./view/template.html',import.meta.url),'utf8')
  const encoded=JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
  save('replay.html',page.replace('<!--TRACE-->',()=>encoded))
}
