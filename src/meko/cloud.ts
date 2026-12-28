import { MCP } from './client.ts'
export class Cloud extends MCP { constructor(home?:string){super('cloud',fetch,home)} }
