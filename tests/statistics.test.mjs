import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {build,checkRow} from '../scripts/statistics/build.mjs'
import {verify} from '../scripts/statistics/verify.mjs'
const tmp=mkdtempSync(join(tmpdir(),'sabatku-statistics-'))
const a=build(tmp)
const db=new DatabaseSync(tmp+'/statistics.db',{readOnly:true})
after(()=>{db.close();rmSync(tmp,{recursive:true,force:true})})
const all=JSON.parse(readFileSync('data/statistics/annual.json'))
function get(id,date='2025-12-31'){
  const row=db.prepare('SELECT measures FROM series WHERE org_id=? AND end_date=?').get('org:'+id,date)
  return row && JSON.parse(row.measures)
}
test('Rebuild and recovery contract',()=>{
  const b=build(tmp+'/repeat')
  assert.deepEqual(a,b)
  verify(tmp)
  assert.throws(()=>verify(tmp,{...a,sha256:'0'.repeat(64)}))
  assert.throws(()=>verify(tmp,{...a,schema:2}))
  assert.throws(()=>verify(tmp,{...a,compressedSha256:'f'.repeat(64)}))
  assert.throws(()=>verify(tmp,{...a,url:'https://example.invalid/file'}))
})
test('Official advance release 2026A regression, period 2025',()=>{
  for(const [id,...expected] of [
    [10010,106936,78061,24372139,1211632,9721006,8611389],
    [13370,8726,3598,1700275,126075,743057,668527],
    [13408,1086,76,95344,4044,59450,50168],
    [13131,969,316,100588,5269,52121,47512],
    [13410,99,14,10925,915,6658,3095],
    [180274,71,4,6166,450,3417,2356],
    [180273,23,5,2705,166,2646,3015],
    [52489,28,2,1864,98,1362,917],
    [32142,4,2,752,61,462,414]
  ]){
    const r=all.find(x=>x.id===id&&x.doc==='ASR2026A'&&x.year===2025&&x.variant==='detail')
    assert.deepEqual([0,1,14,4,2,15].map(i=>r.values[i]),expected)
    assert.equal(checkRow(r),0)
  }
  const divisionIds=[20731,10042,13902,13733,14197,10344,10455,13276,20742,13153,13370,13018,20743]
  const divisionRows=divisionIds.map(id=>all.find(x=>x.id===id&&x.year===2025&&x.doc==='ASR2026A'&&x.variant==='detail'))
  assert(divisionRows.every(Boolean))
  assert.deepEqual(divisionRows.map(row=>row.page),Array(13).fill(22))
  assert.equal(divisionRows.find(row=>row.id===13370).values[14],1700275)
  assert.equal(divisionRows.find(row=>row.id===20731).values[14],5995839)
  assert.equal(divisionRows.find(row=>row.id===10455).values[14],2700224)
  const [west,east]=[13131,13408].map(id=>all.find(x=>x.id===id&&x.year===2025&&x.variant==='detail').values)
  assert.deepEqual([0,1,14,4].map(i=>west[i]+east[i]),[2055,392,195932,9313])
})
test('Historical and midyear snapshots remain distinct, no invented years or rates',()=>{
  assert.equal(get(13410,'2025-06-30').members,10558)
  assert.equal(get(13410,'2025-06-30').churches,95)
  assert.equal(get(13410,'2018-12-31'),undefined)
  assert.deepEqual([2023,2024,2025].map(y=>get(13410,y+'-12-31').members),[23412,10539,10925])
  assert.equal(get(13410).members-get(13410).opening,386)
  assert.equal(get(13410).professions,undefined)
  assert.equal(get(13410).former_baptisms,2)
  assert.ok(get(180273).ss_attendance>get(180273).members)
  assert.equal(get(1012194,'2025-06-30'),undefined)
  assert.equal(db.prepare("SELECT count(*) AS n FROM org_events WHERE org_id='org:13410' AND year=2024").get().n,1)
})
test('Both EIUC rows agree in the supplied PDF, unbalanced rows stay quarantined',()=>{
  const rows=all.filter(r=>r.id===13408&&r.year===2025)
  assert.deepEqual(rows.map(r=>r.values[3]),[96096,96096])
  assert.deepEqual(rows[0].values,rows[1].values)
  assert.equal(get(13408).opening,96096)
  assert.equal(get(13408).members-get(13408).opening,-752)
  assert.equal(db.prepare("SELECT original_sha256 FROM source_documents WHERE id='ASR2026A'").get().original_sha256,
    '6eb7835f0c1c7dc74a33d55340a7f7209346d54391af9812b55a0bd326412dc6')
  assert.equal(get(13408).members,95344)
  assert.equal(get(52489,'2024-12-31'),undefined)
  assert.throws(()=>checkRow({...rows[0],values:[-1,...rows[0].values.slice(1)]}))
})
test('OrgMast field coverage and isolation',()=>{
  const fields=db.prepare("SELECT org_id FROM org_history WHERE parent IN ('org:13408','org:13131','org:1012194')").all()
  assert.equal(fields.length,24)
  for(const field of fields)assert.ok(get(field.org_id.slice(4)))
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE '%user%' OR name LIKE '%digital%'").get().n,0)
  assert.equal(db.prepare("SELECT count(*) n FROM observations WHERE code='members' AND org_id='org:10010' AND end_date BETWEEN '2017' AND '2026'").get().n,9)
})
