import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {TestContext} from 'node:test'
import {Session} from '../src/session.ts'
import {Fixture} from '../src/meko/fixture.ts'
import type {Role} from '../src/core.ts'
import type {MemoryBackend} from '../src/meko/backend.ts'
import {intake,ticket} from '../src/agents/intake.ts'
import {build} from '../src/agents/builder.ts'
import {review} from '../src/agents/reviewer.ts'

export function setup(t:TestContext,run='walkthrough'){
  const root=mkdtempSync(join(tmpdir(),'relay-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const backend=new Fixture(root,run)
  const session=(role:Role,b:MemoryBackend=backend)=>new Session(b,run,role)
  const start=()=>intake(session('intake'),ticket())
  const pause=async()=>{await start();return build(session('builder'),true)}
  const finish=async()=>{await pause();return review(session('reviewer'))}
  return {root,run,backend,session,start,pause,finish}
}
