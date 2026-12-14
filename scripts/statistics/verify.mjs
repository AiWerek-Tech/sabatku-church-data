import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const hash=x=>createHash('sha256').update(x).digest('hex')
export function verify(dir='dist/statistics',m=JSON.parse(readFileSync(dir+'/manifest.json'))){
  assert.equal(m.id,'adventist-statistics')
  assert.equal(m.schema,1)
  assert.match(m.version,/^\d{4}\.\d{2}\.\d{2}\.\d{1,6}$/)
  assert.equal(m.url,'https://github.com/AiWerek-Tech/sabatku-church-data/releases/download/statistics-'+m.version+'/statistics.db.gz')
  const gz=readFileSync(dir+'/statistics.db.gz')
  assert(gz.length<=8*1024*1024 && gz.length===m.compressedBytes)
  assert.equal(hash(gz),m.compressedSha256)
  const raw=gunzipSync(gz,{maxOutputLength:32*1024*1024})
  assert.equal(raw.length,m.bytes)
  assert.equal(hash(raw),m.sha256)
  assert.equal(hash(readFileSync(dir+'/statistics.db')),m.sha256)
  const db=new DatabaseSync(dir+'/statistics.db',{readOnly:true})
  try{
    const scalar=sql=>Object.values(db.prepare(sql).get())[0]
    assert.equal(scalar('PRAGMA integrity_check'),'ok')
    assert.equal(scalar('PRAGMA user_version'),1)
    assert.equal(scalar('SELECT version FROM package_metadata'),m.version)
    assert.equal(scalar('SELECT org_revision FROM package_metadata'),m.orgRevision)
    assert.equal(scalar('SELECT COUNT(*) FROM pragma_foreign_key_check'),0)
    assert.equal(scalar('SELECT count(*) FROM observations'),m.observations)
    assert.equal(scalar('SELECT count(distinct org_id) FROM observations'),m.organizations)
    assert.equal(scalar('SELECT count(*) FROM review'),m.review)
    assert.equal(scalar("SELECT count(*) FROM observations WHERE typeof(value)!='integer' OR value<0"),0)
    assert.equal(scalar("SELECT count(*) FROM observations WHERE variant='snapshot' AND end_date LIKE '%-12-31'"),0)
    assert.equal(scalar("SELECT count(*) FROM observations WHERE variant!='snapshot' AND end_date NOT LIKE '%-12-31'"),0)
    for(const s of db.prepare('SELECT * FROM source_documents').all()){
      assert.match(s.url,/^https:\/\/(documents\.adventistarchives\.org|(?:www\.)?adventistdirectory\.org)\//)
      assert.match(s.extract_sha256,/^[0-9a-f]{64}$/)
    }
  } finally {db.close()}
  return m
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(verify())
