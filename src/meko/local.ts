import { MCP } from './client.ts'
export class Local extends MCP { constructor(home?:string){super('local',fetch,home)} }
