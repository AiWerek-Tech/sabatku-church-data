import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync } from 'node:fs'
import { verify } from './verify.mjs'

// Local staging only. No Git commands, uploads, changes to public/ or automatic promotion.
const dir='dist/statistics'
const m=verify(dir)
const out='dist/preview/statistics-'+m.version
const manifestPath=out+'/public/statistics/manifest.json'
if(existsSync(manifestPath)) {
  const old=JSON.parse(readFileSync(manifestPath,'utf8'))
  assert.equal(m.sha256,old.sha256,'Issue another version for changed data')
}
mkdirSync(out+'/release',{recursive:true})
mkdirSync(out+'/public/statistics',{recursive:true})
copyFileSync(dir+'/statistics.db.gz',out+'/release/statistics.db.gz')
writeFileSync(out+'/release/SHA256SUMS.txt',m.compressedSha256+'  statistics.db.gz\n')
if(process.argv.includes('--check-release')){
  const response=await fetch(m.url,{signal:AbortSignal.timeout(20000)})
  assert.equal(response.status,200)
  assert(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(new URL(response.url).hostname))
  let n=0
  const digest=createHash('sha256')
  for await(const chunk of response.body){
    n+=chunk.length
    assert(n<=m.compressedBytes)
    digest.update(chunk)
  }
  assert.equal(n,m.compressedBytes)
  assert.equal(digest.digest('hex'),m.compressedSha256)
  console.log('Release asset matches local package')
}
copyFileSync(dir+'/manifest.json',manifestPath+'.tmp')
renameSync(manifestPath+'.tmp',manifestPath)
console.log('Local preview only:',out)
