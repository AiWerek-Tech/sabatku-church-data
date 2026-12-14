import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, rmSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const read = path => JSON.parse(readFileSync(path,'utf8'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const keys = 'churches companies attendance opening baptisms former_baptisms professions transfers_in adjustments_in transfers_out deaths dropped missing adjustments_out members ss_attendance'.split(' ')
const metrics = [...keys,'population','population_ratio']
const report = doc => 'https://documents.adventistarchives.org/Statistics/ASR/'+doc+'.pdf'+(doc==='ASR2026A'?'?ID=890':'')
const yearbook = id => 'https://www.adventistyearbook.org/entity?EntityID='+id
export function checkRow(r) {
  assert(/^ASR20\d\dA?$/.test(r.doc) && Number.isInteger(r.page) && r.page>0)
  assert(Number.isInteger(r.year) && [1,2].includes(+r.doc.slice(3,7)-r.year))
  assert(Number.isSafeInteger(r.id) && ['detail','prior','summary'].includes(r.variant))
  assert(r.values.length===16 && r.values.every(x=>x===null || (Number.isSafeInteger(x) && x>=0)))
  if(r.values[14]==null)return NaN
  // Arithmetic check only. Unreported cells never become stored zeroes.
  return r.values.slice(3,15).reduce((sum,x,i)=>x==null?sum:sum+(i<6?x:-x),0)
}
export function build(out='dist/statistics',version=process.env.STATS_VERSION || '2026.12.14.2'){
  assert(/^\d{4}\.\d{2}\.\d{2}\.\d{1,6}$/.test(version))
  const master=read('data/master/organizations.json')
  const orgs=new Map(master.organizations.map(x=>[x.structure_id,x]))
  const snapshots=['ID','MY','TL'].flatMap(c=>{
    const file=read('data/countries/'+c+'/organization-enrichment.json')
    return file.organizations.map(r=>({...r,date:file.snapshot_date}))
  })
  const rows=read('data/statistics/annual.json')
  const original=read('data/statistics/asr-evidence.json')
  assert(/^[a-f0-9]{64}$/.test(original.sha256))
  const pdf='sources/raw/statistics/'+original.sha256+'.pdf'
  if(existsSync(pdf))assert.equal(hash(readFileSync(pdf)),original.sha256)
  for(const r of rows.filter(x=>x.doc==='ASR2026A')){
    const location=r.variant==='summary'?original.eiuc_summary:original.rows[r.id+'-'+r.year]
    assert.equal(location?.[0],r.page)
  }
  const revisions=existsSync('data/statistics/revisions.json')?read('data/statistics/revisions.json'):[]
  mkdirSync(out,{recursive:true})
  const tmp=out+'/candidate.db'
  rmSync(tmp,{force:true})
  const db=new DatabaseSync(tmp)
  const run=(sql,...values)=>db.prepare(sql).run(...values)
  const query=sql=>db.prepare(sql).all()
  db.exec(readFileSync('schema/statistics.v1.sql','utf8')+' BEGIN;')
  run('INSERT INTO package_metadata VALUES(?,?,1)',version,master.period_id)
  metrics.forEach((k,i)=>run('INSERT INTO metrics VALUES(?,?,?)',k,[2,15].includes(i)?'average':i>=4&&i<=13?'flow':'stock',i<2?'units':i===17?'ratio':'persons'))
  for(const o of master.organizations){
    const ext=snapshots.find(x=>x.structure_id===o.structure_id)
    const aliases=[o.orgmast_code,o.display_abbrev,ext?.admfield_id,o.structure_id===13131?'WIUM West Indonesia Union':''].filter(Boolean)
    run('INSERT INTO org_history VALUES(?,?,?,?,?,?,?,?,?)',o.org_id,o.name,o.name_id??null,[...new Set(aliases)].join(' '),o.level,o.parent_structure_id?'org:'+o.parent_structure_id:null,o.country_located??null,ext?.latitude??null,ext?.longitude??null)
    for(const [ns,value] of Object.entries({StructureID:o.structure_id,OrgMastID:ext?.orgmast_code,AdmFieldID:ext?.admfield_id,GUID:o.entity_guid})){
      if(value)run('INSERT INTO org_external_ids VALUES(?,?,?,?)',o.org_id,ns,String(value),master.period_id)
    }
  }
  for(const [id,y,kind] of [[13410,2024,'split'],[13131,2026,'rename_split'],[1012194,2026,'new']]){
    run('INSERT INTO org_events VALUES(?,?,?,?)','org:'+id,y,kind,yearbook(id))
  }
  function source(id,url,edition,stage,extract,sha=null){
    run('INSERT INTO source_documents VALUES(?,?,?,?,?,?,?)',id,url,edition,stage,hash(JSON.stringify(extract)),sha,'review-before-publication')
  }
  function review(id,date,reason,doc,data){
    run('INSERT INTO review VALUES(?,?,?,?,?)','org:'+id,date,reason,doc,JSON.stringify(data))
  }
  function add(id,date,doc,page,variant,values){
    run('INSERT OR IGNORE INTO periods VALUES(?,?)',date,variant==='snapshot'?'snapshot':'annual')
    for(const [code,n] of Object.entries(values)){
      if(n!=null)run('INSERT INTO observations VALUES(?,?,?,?,?,?,?)','org:'+id,date,code,n,doc,page,variant)
    }
  }
  for(const doc of new Set(rows.map(r=>r.doc))){
    source(doc,report(doc),doc,doc.endsWith('A')?'advance':'report',rows.filter(x=>x.doc===doc),doc==='ASR2026A'?original.sha256:null)
  }
  rows.forEach(checkRow)
  const groups=Map.groupBy(rows,r=>r.id+'-'+r.year)
  for(const rev of revisions){
    const r=rev.row
    assert(checkRow(r)===0 && /^[a-f0-9]{64}$/.test(rev.sha256) && rev.url===report(r.doc) && rev.reason?.trim())
    const k=r.id+'-'+r.year
    const prior=groups.get(k)??[]
    assert(rev.supersedes===hash(JSON.stringify(prior)),'Revision must identify exact prior rows')
    assert(orgs.has(r.id),'Unmapped revision')
    const doc=r.doc+'-'+rev.sha256.slice(0,12)
    if(!query('SELECT id FROM source_documents').some(s=>s.id===doc))source(doc,rev.url,r.doc,'revision',revisions.filter(x=>x.sha256===rev.sha256),rev.sha256)
    for(const p of prior)review(p.id,p.year+'-12-31','superseded: '+rev.reason,p.doc,p)
    groups.set(k,[{...r,doc,validated:true}])
  }
  for(const records of groups.values()){
    const r=records[0], date=r.year+'-12-31'
    if(records.some(x=>x.values[14]==null)){review(r.id,date,"missing-closing",r.doc,records);continue}
    const delta=records.map(x=>x.validated===true && x.doc.includes('-')?0:checkRow(x))
    if(!orgs.has(r.id)){review(r.id,date,'unmapped',r.doc,records);continue}
    const values={}
    for(const [i,key] of keys.entries()){
      const set=new Set(records.map(x=>x.values[i]))
      if(set.size===1)values[key]=r.values[i]
      else review(r.id,date,'conflict:'+key,r.doc,records)
    }
    if(delta.some(x=>x!==0) && (records.length===1 || delta.every(x=>x!==0))){
      review(r.id,date,'balance:'+delta.join(','),r.doc,records);continue
    }
    add(r.id,date,r.doc,r.page,r.variant,values)
  }
  for(const r of snapshots){
    if(!r.statistics_text)continue
    const id=r.structure_id,doc='directory-'+id+'-'+r.date
    const m=/Churches: ([\d,]+) Membership: ([\d,]+) \(as of June 30, (\d{4})\) Population: ([\d,]+) Pop\.\/Member Ratio: ([\d,]+)/.exec(r.statistics_text)
    assert(['https://www.adventistdirectory.org','https://adventistdirectory.org'].includes(new URL(r.directory_url).origin))
    source(doc,r.directory_url,r.date,'snapshot',r.statistics_text)
    if(!m || !orgs.has(id) || (id===1012194 && +m[3]<2026)){
      review(id,m?.[3]+'-06-30','snapshot-identity-or-format',doc,r.statistics_text);continue
    }
    const [churches,members,y,population,population_ratio]=m.slice(1).map(x=>Number(x.replaceAll(',','')))
    add(id,y+'-06-30',doc,null,'snapshot',{churches,members,population,population_ratio})
  }
  db.exec('COMMIT')
  assert.equal(query('PRAGMA integrity_check')[0].integrity_check,'ok')
  assert.equal(query('PRAGMA foreign_key_check').length,0)
  const coverage=query('SELECT org_id,end_date,COUNT(*) AS n FROM observations GROUP BY org_id,end_date ORDER BY org_id,end_date')
  assert(coverage.length>0)
  const issues=query('SELECT * FROM review')
  db.close()
  const bytes=readFileSync(tmp), gz=gzipSync(bytes,{level:9})
  assert.deepEqual(gunzipSync(gz),bytes)
  const manifest={id:'adventist-statistics',version,schema:1,orgRevision:master.period_id,observations:coverage.reduce((s,x)=>s+x.n,0),organizations:new Set(coverage.map(x=>x.org_id)).size,periods:[...new Set(coverage.map(x=>x.end_date))].sort(),review:issues.length,bytes:bytes.length,sha256:hash(bytes),compressedBytes:gz.length,compressedSha256:hash(gz),url:'https://github.com/AiWerek-Tech/sabatku-church-data/releases/download/statistics-'+version+'/statistics.db.gz'}
  renameSync(tmp,out+'/statistics.db')
  writeFileSync(out+'/statistics.db.gz',gz)
  for(const [name,object] of Object.entries({coverage,review:issues,manifest}))writeFileSync(out+'/'+name+'.json',JSON.stringify(object,null,2)+'\n')
  return manifest
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)console.log(build())
