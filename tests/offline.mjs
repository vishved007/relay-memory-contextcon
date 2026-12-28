// Applied by the test command and inherited by CLI subprocesses started in tests.
import {Socket} from 'node:net'
import {syncBuiltinESMExports} from 'node:module'
import dns from 'node:dns'
for(const k of ['MEKO_API_KEY','MEKO_MCP_URL','MEKO_DATAPACK_ID','LLM_API_KEY','LLM_MODEL','RELAY_BACKEND'])delete process.env[k]
const deny=()=>{throw new Error('Network disabled in offline tests')}
globalThis.fetch=deny
Socket.prototype.connect=deny
dns.lookup=deny
dns.resolve=deny
dns.promises.lookup=deny
dns.promises.resolve=deny
syncBuiltinESMExports()
process.env.NODE_OPTIONS='--import='+import.meta.url
