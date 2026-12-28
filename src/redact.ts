import { ensure } from './core.ts'

const rules:[string,RegExp][]=[
  ['private-material',/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi],
  ['authorization-match',/\b(?:bearer|basic)\s+[\w.+/~=-]+/gi],
  ['credential',/\b(?:mko_tkn_|sk-|gh[pousr]_|AKIA)[\w-]{5,}/g],
  ['assignment',/\b(?:api[_ -]?key|secret|pass(?:word|wd)|(?:access[_ -]?)?token|authorization|client[_ -]?secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi],
  ['email-match',/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi],
  ['phone-match',/(?<![\w-])(?:\+?\d[\d ().-]{8,}\d)(?![\w-])/g],
  ['deny-list',/\b(?:Infosys|PUMA|customer-confidential|internal-only)\b/gi],
]
const forbidden=/^(?:api[_-]?key|secret|authorization|password|(?:access[_-]?)?token|phone|email|customer[_-]?name|address|ssn|card[_-]?number)$/i

// Clean before the first sink, including a conversation, checkpoint or a file.
// Reject sensitive map keys. Preserve stable opaque IDs outside free text.
export function clean<T>(input:T, counts:Record<string,number>={}):T {
  const replace=(kind:string)=>{counts[kind]=(counts[kind]??0)+1; return '[redacted/'+kind+']'}
  function walk(v:any):any {
    if(typeof v==='string') {
      let s=v
      for(const k of ['MEKO_API_KEY','LLM_API_KEY']) {
        const secret=process.env[k]
        if(secret && secret.length>=6 && s.includes(secret)) s=s.split(secret).join(replace('environment'))
      }
      for(const [kind,re] of rules) s=s.replace(re,()=>replace(kind))
      return s
    }
    if(Array.isArray(v)) return v.map(walk)
    if(v && typeof v==='object') return Object.fromEntries(Object.entries(v).map(([k,x])=>{
      ensure(!['__proto__','constructor','prototype'].includes(k)&&walk(k)===k,'Unsafe input field name.')
      return [k,forbidden.test(k)?replace('sensitive-field'):walk(x)]
    }))
    return v
  }
  return walk(input)
}
export function assertSanitized(data:unknown) {
  ensure(JSON.stringify(clean(data))===JSON.stringify(data),'Unsafe content stopped before write.')
}
