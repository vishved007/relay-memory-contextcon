import {fixture,json,type Ledger} from './core.ts'
import {tag} from './meko/backend.ts'
import type {Session} from './session.ts'

export async function measure(s:Session,l:Ledger) {
  const questions:{query:string,target:string}[]=json(fixture('questions.json'))
  const answers=[]
  for(const q of questions) {
    const ranked=(await s.search('context_search',q.query,3)).slice(0,3)
    const refs=ranked.map(h=>tag(h.text,l.run)||h.text.match(/\[MX-[RC]\d\]/)?.[0]||h.source)
    answers.push({...q,top:refs,hit:refs.includes(q.target)})
  }
  return {backend:l.backend,model:'deterministic lexical policy',run:l.run,revision:l.rev,
    comparison:l.comparison,recall:{k:3,hits:answers.filter(a=>a.hit).length,total:answers.length,answers},
    resume:l.resume,review:l.checks}
}
