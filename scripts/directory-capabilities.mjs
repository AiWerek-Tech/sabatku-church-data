// v1 directory packs may predate either optional table. Missing data is not a zero.
export function optionalOrganizationData(db){
  const names=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('organization_statistics','digital_ministry_snapshots')").all().map(r=>r.name))
  const official=names.has('organization_statistics')
  const digital=names.has('digital_ministry_snapshots')
  return {
    official,digital,
    stats:official?db.prepare('SELECT org_id, period_label, official_churches, official_membership, source_name FROM organization_statistics').all():[],
    reach:digital?db.prepare('SELECT * FROM digital_ministry_snapshots').all():[]
  }
}
