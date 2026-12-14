import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { checkRow } from './build.mjs'

const raw='sources/raw/statistics'
const dest='dist/statistics'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const put=(path,data)=>{ writeFileSync(path+'.tmp',JSON.stringify(data,null,2)+'\n');renameSync(path+'.tmp',path) }
const rows=json('data/statistics/annual.json')
const master=json('data/master/organizations.json')
const revisions='data/statistics/revisions.json'
const previous=existsSync(revisions)?json(revisions):[]
const cmd=process.argv[2]
const url=doc=>'https://documents.adventistarchives.org/Statistics/ASR/'+doc+'.pdf'+(doc==='ASR2026A'?'?ID=890':'')
const docs=Array.from(new Set([...rows,...previous.map(p=>p.row)].map(x=>x.doc))).sort()
const budget=48*1024*1024
mkdirSync(raw,{recursive:true})
mkdirSync(dest,{recursive:true})
const proof=json('data/statistics/asr-evidence.json')
const registry=docs.map(doc=>({doc,url:url(doc),pages:[...new Set(rows.filter(r=>r.doc===doc).map(r=>r.page))].sort((a,b)=>a-b),
  permission:'review-required',sha256:doc==='ASR2026A'?proof.sha256:existsSync(raw+'/'+doc+'.json')?json(raw+'/'+doc+'.json').sha256:null}))
const registryPath=dest+'/sources.json'
put(registryPath,registry)

async function fetchOne(doc){
  assert(/^ASR20\d\dA?$/.test(doc))
  const file=raw+'/'+doc+'.json'
  const cache=existsSync(file)?json(file):null
  const headers={'User-Agent':'SabatKu-Statistics-Catalog/1.0','Accept':'application/pdf'}
  if(cache && existsSync(raw+'/'+cache.sha256+'.pdf') && hash(readFileSync(raw+'/'+cache.sha256+'.pdf'))===cache.sha256){
    if(cache.etag)headers['If-None-Match']=cache.etag
    if(cache.modified)headers['If-Modified-Since']=cache.modified
  }
  for(let attempt=0;attempt<3;attempt++){
    if(attempt)await sleep(2000*2**attempt)
    let res
    try{res=await fetch(url(doc),{headers,redirect:'manual',signal:AbortSignal.timeout(30000)})}
    catch(e){if(attempt===2)throw e;continue}
    if(res.status===304)return {doc,status:304,sha256:cache.sha256}
    if(res.status!==200){
      await res.body?.cancel()
      if(res.status>=500 && attempt<2)continue
      return {doc,status:res.status,review:true}
    }
    const parts=[]
    let total=0
    for await(const chunk of res.body){
      total+=chunk.byteLength
      assert(total<=budget,'PDF exceeds ingestion limit')
      parts.push(chunk)
    }
    const bytes=Buffer.concat(parts)
    assert(bytes.subarray(0,5).toString()==='%PDF-' && bytes.subarray(-4096).includes('%%EOF'))
    const sha256=hash(bytes)
    const out=raw+'/'+sha256+'.pdf'
    writeFileSync(out+'.tmp',bytes)
    renameSync(out+'.tmp',out)
    const record={doc,sha256,url:url(doc),etag:res.headers.get('etag'),modified:res.headers.get('last-modified'),retrieved:new Date().toISOString()}
    put(file,record)
    return {doc,status:200,sha256,changed:cache?.sha256!==sha256}
  }
}

if(cmd==='discover'){
  console.log(registry)
}else if(cmd==='fetch'){
  const requested=process.argv.slice(3)
  const log=[]
  for(const doc of requested.length?requested:docs){
    if(log.length)await sleep(2000)
    try{log.push(await fetchOne(doc))}
    catch(e){log.push({doc,review:true,error:e.message})}
    put(dest+'/acquisition.json',log)
    console.log(log.at(-1))
  }
  if(log.some(x=>x.review))process.exitCode=1
}else if(cmd==='extract'){
  // Manual table export from an authorized PDF, one canonical 16-column JSON record per row.
  const [pdf,table]=process.argv.slice(3)
  assert(pdf && table,'Provide source.pdf and table.json')
  const bytes=readFileSync(pdf)
  assert(bytes.length<=budget && bytes.subarray(0,5).toString()==='%PDF-' && bytes.subarray(-4096).includes('%%EOF'))
  const sha256=hash(bytes)
  const candidates=json(table)
  assert(Array.isArray(candidates) && candidates.length>0)
  const seen=new Set()
  const proposed=candidates.map(row=>{
    assert.deepEqual(Object.keys(row).sort(),['doc','id','page','values','variant','year'])
    assert.equal(checkRow(row),0)
    assert(master.organizations.some(o=>o.structure_id===row.id),'Unknown organization')
    assert.equal(row.doc,candidates[0].doc)
    const k=row.id+'-'+row.year
    assert(!seen.has(k),'Duplicate period')
    seen.add(k)
    const match=r=>r.id===row.id && r.year===row.year
    const old=previous.filter(x=>match(x.row)).at(-1)
    const prior=old?[{...old.row,doc:old.row.doc+'-'+old.sha256.slice(0,12),validated:true}]:rows.filter(match)
    return {row,sha256,url:url(row.doc),supersedes:hash(JSON.stringify(prior)),reason:''}
  })
  copyFileSync(pdf,raw+'/'+sha256+'.pdf')
  put(dest+'/proposed.json',proposed)
  console.log('Review data, source page, header and reason before appending approved changes to '+revisions)
}else if(cmd==='normalize'){
  for(const row of rows)checkRow(row)
  const units=new Set(master.organizations.map(o=>o.structure_id))
  put(dest+'/normalized.json',rows.map(r=>({...r,org_id:units.has(r.id)?'org:'+r.id:null,date:r.year+'-12-31'})))
}else if(cmd==='reconcile'){
  const groups=Map.groupBy(json(dest+'/normalized.json'),r=>r.org_id+'-'+r.date)
  const changes=[]
  for(const [key,rs] of groups){
    if(rs.some(x=>!x.org_id || checkRow(x)!==0)||rs.length>1)changes.push({key,rows:rs})
  }
  put(dest+'/differences.json',changes)
  console.log(changes.length,'items for review in source extracts')
}else throw Error('Use discover, fetch, extract, normalize or reconcile')
