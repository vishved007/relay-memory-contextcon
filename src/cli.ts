import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFileSync,appendFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Fault,ensure,record,decisions,json,iso,validateRun,OFFLINE,type Role,type Packet,type Plan} from './core.ts'
import {Fixture} from './meko/fixture.ts'
import {Cloud} from './meko/cloud.ts'
import {Local} from './meko/local.ts'
import {Session} from './session.ts'
import {build} from './agents/builder.ts'
import {intake,ticket} from './agents/intake.ts'
import {review} from './agents/reviewer.ts'
import {approve} from './agents/human.ts'
import {explain,replay} from './agents/policy.ts'
import {measure} from './metrics.ts'
import {exportAll} from './report.ts'
import {orderEvidence} from './local-model.ts'

const usage='Relay Memory · ContextCon 07\n'+OFFLINE+
  '\nnode src/cli.ts demo | intake [--incomplete | --ticket file] | builder [--pause | --stop] [--local-model] | resume | reviewer | audit [--explain ID] | metrics | replay | doctor | promote --id ID [--confirm memory-id]\nOptional --run name. Read README.md for explicit Meko modes.'
const exe=fileURLToPath(import.meta.url)
function args(argv:string[]){
  const command=argv.shift()??'help'
  const allowed:Record<string,string[]>={demo:[],intake:['--ticket','--incomplete'],builder:['--stop','--pause','--local-model'],
    reviewer:[],resume:[],replay:[],audit:['--explain','--local-selector'],metrics:[],doctor:[],promote:['--id','--confirm'],help:[],'--help':[]}
  ensure(Object.hasOwn(allowed,command),usage)
  const flags:Record<string,string>={}
  while(argv.length){
    const k=argv.shift()!
    ensure(['--run',...allowed[command]].includes(k)&&!flags[k],'Unexpected argument. Use --help.')
    if(['--pause','--stop','--incomplete','--local-selector','--local-model'].includes(k))flags[k]='yes'
    else {
      const value=argv.shift()
      ensure(value&&!value.startsWith('--'),'Missing flag value.')
      flags[k]=value
    }
  }
  ensure(!(flags['--incomplete']&&flags['--ticket'])&&!(flags['--stop']&&flags['--pause']),'Choose one option.')
  return {command,flags}
}
async function demo(run:string) {
  console.log('Rehearsing '+run+' in separate processes.')
  async function stage(cmd:string[],reject=false,kill=false){
    const child=spawn(process.execPath,[exe,...cmd,'--run',run],{stdio:['ignore','pipe','pipe']})
    let out='',err='',killed=false
    child.stdout.on('data',chunk=>{
      out+=chunk
      process.stdout.write(chunk)
      if(kill&&!killed&&out.includes('PAUSED AFTER CHECKPOINT')){
        killed=child.kill('SIGKILL')
      }
    })
    child.stderr.on('data',chunk=>{err+=chunk})
    const timeout=setTimeout(()=>child.kill('SIGKILL'),30000)
    try {
      const [code,signal]=await new Promise<[number|null,string|null]>((res,rej)=>{
        child.once('error',rej)
        child.once('close',(code,signal)=>res([code,signal]))
      })
      if(reject){
        ensure(code===2&&err.includes('impact, rollback'),'Lens rehearsal did not reject the expected fields.')
        console.log(err.trim())
      }else if(kill){
        ensure(killed&&(signal==='SIGKILL'||(process.platform==='win32'&&code!==0)),'Builder did not stop at checkpoint.')
        console.log('Builder process terminated by the demo. Starting a cold Reviewer.')
      }else{
        if(code!==0)process.stderr.write(err)
        ensure(code===0,'Demo stage failed: '+cmd[0])
      }
    } finally {clearTimeout(timeout)}
  }
  await stage(['intake','--incomplete'],true)
  await stage(['intake'])
  await stage(['builder','--pause'],false,true)
  await stage(['resume'])
  await stage(['replay'])
  await stage(['metrics'])
}
async function main(){
  const {command,flags}=args(process.argv.slice(2))
  if(['--help','help'].includes(command)){console.log(usage);return}
  const mode=process.env.RELAY_BACKEND||'fixture'
  ensure(['fixture','cloud','local'].includes(mode),'Unknown backend. Choose fixture, cloud or local.')
  ensure(mode!=='fixture'||(!flags['--local-model']&&!flags['--local-selector']),'Local model calls are disabled in offline rehearsal.')
  const run=validateRun(flags['--run']??(command==='demo'?'demo-'+randomUUID().slice(0,8):'market-x'))
  const root=resolve(process.env.RELAY_HOME||'.')
  const dir=join(root,'out',mode,run)
  console.log(mode==='fixture'?OFFLINE:'MEKO '+mode.toUpperCase()+(flags['--local-model']?' · scripted policy + local model · synthetic data':' · scripted policy · synthetic data'))
  if(command==='demo'){
    ensure(mode==='fixture','demo is offline only. Use individual commands for Meko.')
    await demo(run)
    return
  }
  const store=mode==='cloud'?new Cloud(root):mode==='local'?new Local(root):new Fixture(root,run)
  if(command==='doctor'){
    if(store instanceof Fixture)console.log('File store only. No Meko connection attempted.')
    else console.log(JSON.stringify(await store.doctor(),null,2))
    return
  }
  const roles:Record<string,Role>={intake:'intake',builder:'builder',reviewer:'reviewer',resume:'reviewer',promote:'human'}
  const s:Session=new Session(store,run,roles[command]??'auditor',call=>{
    mkdirSync(dir,{recursive:true})
    appendFileSync(join(dir,'operations.ndjson'),JSON.stringify({at:iso(),session:s.turn.session,command,...call})+'\n',{mode:0o600})
    if(mode!=='fixture') console.log(call.tool,call.ok?'OK':'ERROR',call.ms+' ms')
  })
  if(command==='intake'){
    const data=flags['--ticket']?json(readFileSync(flags['--ticket'],'utf8')):ticket(!!flags['--incomplete'])
    const l=await intake(s,data)
    console.log('Lens passed. Packet, sources, open question and checkpoint recorded.',l.redactions)
  }else if(command==='builder'){
    const l=await build(s,!!(flags['--stop']||flags['--pause']),!!flags['--local-model'])
    console.log('First operation: '+s.turn.calls[0].tool+' · session '+s.turn.session)
    console.log(explain(record(l,'D01')))
    console.log('Committed deliveries: '+l.cursor+' · '+l.phase)
    if(flags['--pause']){
      console.log('PAUSED AFTER CHECKPOINT · close this process with Ctrl+C. Run resume in a new terminal.')
      await new Promise(()=>setInterval(()=>{},60000))
    }
  }else if(command==='resume'||command==='reviewer'){
    const l=await review(s)
    if(!s.turn.conversation)console.log('Existing sign-off reused. No new writes.')
    console.log('Cold recovery: '+l.resume?.wall_ms+' ms · '+l.resume?.calls+' calls · next '+l.resume?.next)
    console.log('Review '+l.phase+' · '+decisions(l).length+' decisions · shared: '+(l.promotions.map(p=>p.id).join(', ')||'none'))
    ensure(l.phase==='approved','Replay did not match. No fix was promoted.')
  }else if(command==='promote'){
    ensure(/^[A-Z]\d{2}$/.test(flags['--id']??''),'Specify --id with a record ID.')
    console.log(await approve(s,flags['--id'],flags['--confirm']))
  }else{
    const l=await s.restore()
    ensure(l.plan,'No plan yet. Run the Builder.')
    const p=await s.get<Packet>(l.packet,'packet v1')
    const plan=await s.get<Plan>(l.plan,'plan v'+(l.checks?2:1))
    if(command==='replay'){
      const state=replay(l,p)
      console.log('Replay matched '+l.cursor+' deliveries. Paid in the simulation: '+[...state.paid].join(', ')+'. No writes to context.')
      return
    }
    const id=flags['--explain']||'D01'
    ensure(/^[A-Z]\d{2}$/.test(id),'Invalid decision ID.')
    const d=record(l,id)
    console.log(explain(d))
    if(flags['--local-selector']){
      ensure(mode!=='fixture','Local selector is disabled in the offline rehearsal.')
      console.log('Local evidence order:',await orderEvidence(d))
    }
    const stats=command==='metrics'?await measure(s,l):undefined
    if(stats)console.log('Lexical tokens: '+stats.comparison.baseline+' full / '+stats.comparison.slice+' retrieved. Same correct result: '+
      stats.comparison.equal_and_correct+'. Top-3 hits: '+stats.recall.hits+'/'+stats.recall.total+'.')
    exportAll(dir,l,p,plan,stats)
    console.log('View '+join('out',mode,run,'replay.html')+' · audit.md · trace.json · ledger.sqlite'+(stats?' · metrics.json':''))
  }
}
main().catch(err=>{
  const msg=err instanceof Fault?err.message:'Operation failed. Check input files, paths and configuration.'
  console.error(msg)
  process.exitCode=msg.startsWith('Lens rejected')?2:1
})
