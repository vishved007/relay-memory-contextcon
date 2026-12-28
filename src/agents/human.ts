import {ensure,record} from '../core.ts'
import {asMemory,mayPromote,type Session} from '../session.ts'

export async function approve(s:Session,id:string,confirmation?:string){
  const l=await s.restore()
  ensure(mayPromote(l,'human',id),'Not eligible for human sign-off.')
  s.verifyPrivate(id)
  const text=asMemory(record(l,id))
  const mid=l.ids[id]
  const preview='Move this private memory to shared knowledge visible to every datapack member. This removes the private copy.\n'+text+'\nMemory ID: '+mid
  if(!confirmation)return preview
  ensure(confirmation===mid,'Approval ID did not match the current record.')
  await s.begin('Approve '+id+' after checking the exact record. '+text)
  await s.promote(id,'Human explicitly confirmed collective visibility and removal of the private copy.',confirmation)
  await s.finish('Approved and promoted '+id+'.')
  return 'Promotion recorded for '+id+'.'
}
