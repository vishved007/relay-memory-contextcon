import {ensure,Fault,json,type Data} from '../core.ts'
import {clean} from '../redact.ts'

type PrivateValues={key?:string,fields?:string[]}
const genericFailure='Meko tool failed. Verify permissions, tool schemas and remaining quota.'

// Pick one diagnostic, never stringify a reply, validation input or headers.
function serverMessage(v:any,depth=0):string {
  if(!v||depth>8)return ''
  if(typeof v==='string'){
    const text=v.trim()
    if(/^(?:\{|\[\s*[\[{"\]]|".*"$)/s.test(text)){
      try {return serverMessage(JSON.parse(text),depth+1)} catch {return ''}
    }
    return text
  }
  if(Array.isArray(v))return serverMessage(v[0],depth+1)
  if(typeof v!=='object')return ''
  const part=Array.isArray(v.content)?v.content.find((p:any)=>p?.type==='text'&&typeof p.text==='string'&&p.text.trim()):null
  for(const field of [v.message,v.msg,v.detail,v.error,v.errors,v.structuredContent,v.result,part?.text,typeof v.data==='object'&&v.data]){
    const reason=serverMessage(field,depth+1)
    if(reason)return reason
  }
  return ''
}

export function toolFault(value:unknown,hidden:PrivateValues,fallback=genericFailure){
  let text=serverMessage(value)
  // Strip terminal controls, echoed validation input and credentials before
  // clipping a single line. Keep the field name and actual validation reason.
  text=text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\p{Cf}/gu,'')
  const key=hidden.key??process.env.MEKO_API_KEY
  if(key)text=text.replaceAll(key,'[redacted]')
  for(const field of hidden.fields??[]){
    if(typeof field!=='string'||!field)continue
    // A short selector such as "p" must not alter every word containing it.
    const match=field.length<6?new RegExp('(?<!\\w)'+RegExp.escape(field)+'(?!\\w)','g'):field
    text=text.replaceAll(match,'…')
  }
  text=text.slice(0,2048).replace(/[\s\p{Cc}]+/gu,' ')
    .replace(/["']([\w -]{1,32})["']\s*[:=]/g,'$1=')
    .replace(/(?:\b(?:input_value|headers|request_body)\s*[:=]|\{).*/i,'[redacted]')
    .replace(/https?:\/\/\S+|mko_tkn_\S*|\b(?:Bearer|Basic)\s+\S+/gi,'[redacted]')
  const reason=clean(text).trim().slice(0,400)
  return new Fault(reason?'Meko tool failed. '+reason:fallback)
}

function rejection(error:unknown) {
  switch(error){
    case 'conversation_id_required':return 'Meko requires a conversation ID (conversation_id_required).'
    case 'datapack_id_required':return 'Meko requires a datapack ID (datapack_id_required).'
    case 'datapack_access_denied':return 'Meko denied access to the datapack (datapack_access_denied).'
    case 'too_many_datapacks':return 'Meko refused an oversized listing (too_many_datapacks).'
    case 'free_tier_limit_reached':return 'Meko reported a usage limit (free_tier_limit_reached).'
  }
}

function failed(v:Data){
  const badStatus=(s:unknown)=>/^(error|failed|failure|[45]\d\d)$/i.test(String(s??''))
  return v.success===false||v.ok===false||badStatus(v.status)||badStatus(v.status_code)
}

function errorDetail(d:any):boolean {
  if(typeof d==='string'){
    return /\b(error|failed|failure|forbidden|denied|unauthorized|invalid|not found|not authenticated|quota exceeded|limit reached|id required)\b/i
      .test(d.replaceAll('_',' '))
  }
  if(Array.isArray(d))return d.length>0 // validation errors
  return typeof d!=='object'||!!(d.error||d.errors||d.code||d.msg||d.message||d.detail||d.isError)||failed(d)
}

function checkEnvelope(v:any,lookup:boolean,hidden:PrivateValues={}) {
  if(!v||typeof v!=='object'||Array.isArray(v))return
  // Doctor keeps its shape-only diagnostics. Operational tools may also
  // return an error inside a normal, isError:false MCP result.
  const fault=(fallback:string)=>lookup?new Fault(fallback):toolFault(v,hidden,fallback)
  if(v.isError)throw fault(genericFailure)
  ensure(!v.memory_extraction_skipped&&!v.conversation_search_skipped,'Meko skipped part of the request. Inspect service status and quotas.')
  if(v.error){
    const known=rejection(v.error.code??v.error)
    if(known)throw new Fault(known)
    throw fault('Meko returned an error. Check access, tool schemas and quotas.')
  }
  if(failed(v))throw fault('Meko reported a failed operation.')
  // A note can accompany a successful listing. Never treat a detail-only
  // response as rows. Keep the original conservative rule on other tools.
  if(v.detail&&(!lookup||errorDetail(v.detail)))throw fault('Meko returned an error detail. Check access and tool inputs.')
}

// Meko returns JSON in a text block and, when available, the same JSON in
// structuredContent.result. Check each envelope BEFORE discarding metadata.
export function unpack(result:any,name?:string,hidden:PrivateValues={}) {
  const lookup=name==='datapack_list'||name==='datapack_search'
  function decode(text:string){
    // Some legacy tool errors are plain text even with isError:false.
    if(!lookup&&/^\s*error\s*:/i.test(text))throw toolFault(text,hidden)
    return json(text)
  }
  ensure(result,'Missing MCP tool result.')
  checkEnvelope(result,lookup,hidden)
  let v=result.structuredContent
  if(v==null){
    const parts=Array.isArray(result.content)?result.content.filter((p:Data)=>p?.type==='text'):[]
    ensure(parts.length===1&&typeof parts[0].text==='string','Expected one JSON tool result.')
    v=decode(parts[0].text)
  }
  if(!lookup){
    // Do not descend into arbitrary data fields in memories, documents or artifacts.
    if(v?.result&&Object.keys(v).length===1)v=typeof v.result==='string'?decode(v.result):v.result
    checkEnvelope(v,false,hidden)
    checkEnvelope(v?.data,false,hidden)
    return v?.data??v
  }
  for(let depth=0;depth<8;depth++){
    if(typeof v==='string')v=json(v)
    checkEnvelope(v,true)
    if(Array.isArray(v))return v
    ensure(v&&typeof v==='object','Unrecognized datapack result.')
    const channels=['result','data','datapacks','items'].filter(k=>v[k]!=null)
    ensure(channels.length===1,'Unrecognized or ambiguous datapack result.')
    const [key]=channels
    if(key==='datapacks'||key==='items'){
      ensure(Array.isArray(v[key]),'Expected an array of datapacks.')
      return v
    }
    v=v[key]
  }
  throw new Fault('Datapack result nesting limit exceeded.')
}

export function datapackPage(value:any){
  const rows:any[]=Array.isArray(value)?value:value.datapacks??value.items
  ensure(value.has_more==null||typeof value.has_more==='boolean','Invalid datapack paging flag.')
  const entries=rows.map(row=>{
    checkEnvelope(row,true)
    const id=row?.datapack_id??row?.id,name=row?.datapack_name??row?.name
    ensure(typeof id==='string'&&id.trim()&&typeof name==='string'&&name.trim(),'Invalid datapack identity.')
    ensure((row.id==null||row.id===id)&&(row.name==null||row.name===name),'Conflicting datapack identity fields.')
    return {id,name}
  })
  return {entries,more:value.has_more===true,cursor:value.next_cursor}
}

// Describe structure, never values. Arbitrary object keys are also untrusted.
// Inspect one array member and bound both depth and total work/output.
const fields=['structuredContent','result','data','datapacks','items','id','datapack_id','name','datapack_name',
  'has_more','next_cursor','total','isError','error','detail','code','message','status','status_code','ok','success',
  'results','rows','payload','errors','reason','metadata','msg','loc',
  'memory_extraction_skipped','conversation_search_skipped','content','type','text']
export function resultShape(raw:unknown):string {
  if(raw===undefined)return 'unavailable (no tool result)'
  let remaining=64
  function describe(v:any,depth:number,field=''):unknown {
    if(--remaining<0||depth>9)return 'truncated'
    if(v===null)return 'null'
    if(typeof v==='string'&&['result','text','data','structuredContent'].includes(field)){
      try {return {json:describe(JSON.parse(v),depth+1)}} catch {return 'string'}
    }
    if(typeof v!=='object')return typeof v
    if(Array.isArray(v))return v.length?{array:v.length,first:describe(v[0],depth+1)}:{array:0}
    const shape:Data={}
    for(const k of fields){
      if(remaining<=0)break
      if(Object.hasOwn(v,k))shape[k]=describe(v[k],depth+1,k)
    }
    const omitted=Object.keys(v).length-Object.keys(shape).length
    if(omitted)shape.otherFields=omitted
    return shape
  }
  return JSON.stringify(describe(raw,0))
}
