import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import test from 'node:test'
import {optionalOrganizationData} from '../scripts/directory-capabilities.mjs'
test('Original v1, enriched v1 and optional digital data are independent',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    db.exec("CREATE TABLE organizations(org_id TEXT PRIMARY KEY); INSERT INTO organizations VALUES('org:13410')")
    assert.deepEqual(optionalOrganizationData(db),{official:false,digital:false,stats:[],reach:[]})
    db.exec("CREATE TABLE organization_statistics(org_id, period_label, official_churches, official_membership, source_name); INSERT INTO organization_statistics VALUES('org:13410','2025-06-30',95,10558,'Directory')")
    assert.equal(optionalOrganizationData(db).stats[0].official_membership,10558)
    assert.equal(optionalOrganizationData(db).digital,false)
    db.exec('CREATE TABLE digital_ministry_snapshots(org_id, total_reach)')
    assert.equal(optionalOrganizationData(db).digital,true)
    assert.deepEqual(optionalOrganizationData(db).reach,[])
    db.exec('DROP TABLE organization_statistics')
    assert.equal(optionalOrganizationData(db).official,false)
    assert.equal(db.prepare('SELECT org_id FROM organizations').get().org_id,'org:13410')
  }finally{db.close()}
})
