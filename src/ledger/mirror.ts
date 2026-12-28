import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import type {Ledger} from '../core.ts'

export function mirror(file:string,l:Ledger) {
  const db=new DatabaseSync(file)
  try {
    db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
    db.exec('BEGIN IMMEDIATE; DELETE FROM ledger; DELETE FROM tools;')
    const insert=db.prepare('INSERT INTO ledger(event,object_id,role,session_id,created_at,detail) VALUES(?,?,?,?,?,?)')
    const call=db.prepare('INSERT INTO tools VALUES(?,?,?,?,?,?,?)')
    for(const t of l.turns) {
      insert.run('turn',t.session,t.role,t.session,t.at,JSON.stringify(t))
      const entries=[
        ...l.records.filter(r=>r.session_id===t.session).map(r=>({kind:r.kind,id:r.id,at:r.created_at,value:r})),
        ...l.promotions.filter(p=>p.session===t.session).map(p=>({kind:'promotion',id:p.id,at:p.at,value:p}))
      ].sort((a,b)=>a.at.localeCompare(b.at))
      for(const e of entries)insert.run(e.kind,e.id,t.role,t.session,e.at,JSON.stringify(e.value))
      t.calls.forEach((op,i)=>call.run(t.session,i+1,op.tool,op.detail,op.ms,Number(op.ok),JSON.stringify(op.hits??[])))
    }
    db.exec('COMMIT')
    return db.prepare("SELECT * FROM audit WHERE event='decision'").all()
  } finally {db.close()}
}
