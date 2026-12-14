-- SabatKu Connect Directory Database Schema v1
-- Read-only offline SQLite + FTS4 package distributed via GitHub Releases.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = DELETE;

CREATE TABLE dataset_metadata (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);

CREATE TABLE countries (
    country_id TEXT PRIMARY KEY NOT NULL,
    orgmast_numeric_id INTEGER,
    name TEXT NOT NULL,
    full_name TEXT,
    continent_code TEXT,
    currency_code TEXT,
    latitude REAL,
    longitude REAL
);

CREATE TABLE organizations (
    org_id TEXT PRIMARY KEY NOT NULL,
    structure_id INTEGER UNIQUE NOT NULL,
    parent_structure_id INTEGER,
    level INTEGER NOT NULL,
    orgmast_code TEXT NOT NULL,
    display_abbrev TEXT,
    name TEXT NOT NULL,
    name_id TEXT,
    structure_type TEXT NOT NULL,
    tree_path TEXT NOT NULL,
    code_path TEXT NOT NULL,
    country_located TEXT,
    territory_ids_json TEXT,
    period_start INTEGER NOT NULL DEFAULT 0,
    period_end INTEGER NOT NULL DEFAULT 999999,
    is_attached INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    entity_guid TEXT,
    website_url TEXT
);

CREATE INDEX idx_org_parent ON organizations(parent_structure_id);
CREATE INDEX idx_org_level ON organizations(level);
CREATE INDEX idx_org_code ON organizations(orgmast_code);

CREATE TABLE entities (
    entity_id TEXT PRIMARY KEY NOT NULL,
    entity_category TEXT NOT NULL,
    entity_subtype TEXT NOT NULL,
    orgmast_type_code TEXT,
    name TEXT NOT NULL,
    name_official TEXT,
    parent_org_id TEXT NOT NULL,
    union_org_id TEXT,
    division_org_id TEXT,
    country_id TEXT NOT NULL,
    region_id TEXT,
    province TEXT,
    regency_city TEXT,
    district_kecamatan TEXT,
    locality_village TEXT,
    street_address TEXT,
    postal_code TEXT,
    latitude REAL,
    longitude REAL,
    coord_precision TEXT NOT NULL DEFAULT 'none',
    shared_coord_count INTEGER NOT NULL DEFAULT 0,
    npsn TEXT,
    school_level TEXT,
    is_boarding INTEGER NOT NULL DEFAULT 0,
    accreditation TEXT,
    -- Metadata publik & kontak institusi
    service_schedules_json TEXT,
    phone_public TEXT,
    website_url TEXT,
    directory_url TEXT,
    picture_url TEXT,
    published_membership_count INTEGER,
    membership_period TEXT,
    building_osm_id TEXT,
    verification_status TEXT NOT NULL,
    primary_source TEXT NOT NULL,
    freshness_confirmed_count INTEGER NOT NULL DEFAULT 0,
    last_verified_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (parent_org_id) REFERENCES organizations(org_id)
);

CREATE INDEX idx_ent_cat_country ON entities(country_id, entity_category, is_active);
CREATE INDEX idx_ent_parent_org ON entities(parent_org_id, entity_category);
CREATE INDEX idx_ent_union ON entities(union_org_id, entity_category);
CREATE INDEX idx_ent_region ON entities(region_id, entity_category);
CREATE INDEX idx_ent_school_level ON entities(entity_category, school_level);
CREATE INDEX idx_ent_npsn ON entities(npsn);
CREATE INDEX idx_ent_geo ON entities(latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE TABLE entity_external_ids (
    entity_id TEXT NOT NULL,
    source_system TEXT NOT NULL,
    external_id TEXT NOT NULL,
    PRIMARY KEY (source_system, external_id),
    FOREIGN KEY (entity_id) REFERENCES entities(entity_id)
);

CREATE INDEX idx_extid_entity ON entity_external_ids(entity_id);

CREATE TABLE entity_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id TEXT NOT NULL,
    alias_name TEXT NOT NULL,
    alias_type TEXT NOT NULL DEFAULT 'local',
    FOREIGN KEY (entity_id) REFERENCES entities(entity_id)
);

CREATE INDEX idx_alias_entity ON entity_aliases(entity_id);

CREATE TABLE entity_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id TEXT NOT NULL,
    source_name TEXT NOT NULL,
    source_url TEXT,
    retrieved_at TEXT NOT NULL,
    license_note TEXT,
    FOREIGN KEY (entity_id) REFERENCES entities(entity_id)
);

CREATE INDEX idx_src_entity ON entity_sources(entity_id);

CREATE TABLE entity_redirects (
    old_entity_id TEXT PRIMARY KEY NOT NULL,
    new_entity_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    redirected_at TEXT NOT NULL
);

CREATE TABLE entity_attributes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id TEXT NOT NULL,
    attr_group TEXT NOT NULL,
    attr_key TEXT NOT NULL,
    attr_label TEXT,
    attr_value TEXT NOT NULL,
    source_name TEXT,
    source_url TEXT,
    period_label TEXT,
    FOREIGN KEY (entity_id) REFERENCES entities(entity_id)
);

CREATE INDEX idx_attr_entity ON entity_attributes(entity_id, attr_group);

CREATE TABLE organization_statistics (
    org_id TEXT NOT NULL,
    period_label TEXT NOT NULL,
    official_churches INTEGER,
    official_membership INTEGER,
    population INTEGER,
    pop_member_ratio INTEGER,
    street_address TEXT,
    phone_public TEXT,
    email_public TEXT,
    directory_url TEXT,
    source_name TEXT NOT NULL,
    source_url TEXT,
    retrieved_at TEXT NOT NULL,
    PRIMARY KEY (org_id, period_label, source_name),
    FOREIGN KEY (org_id) REFERENCES organizations(org_id)
);

CREATE INDEX idx_org_stats_org ON organization_statistics(org_id);

CREATE TABLE digital_ministry_snapshots (
    snapshot_id TEXT PRIMARY KEY NOT NULL,
    country_id TEXT NOT NULL,
    org_id TEXT,
    provider_name TEXT NOT NULL,
    metric_scope TEXT NOT NULL,
    total_reach INTEGER,
    registered_churches INTEGER,
    connected_social_accounts INTEGER,
    snapshot_period_label TEXT NOT NULL,
    source_url TEXT NOT NULL,
    methodology_note TEXT NOT NULL,
    retrieved_at TEXT NOT NULL
);

CREATE INDEX idx_digital_snapshots_country ON digital_ministry_snapshots(country_id);

CREATE VIRTUAL TABLE directory_fts USING fts4(
    entity_id,
    entity_category,
    country_id,
    searchable_text,
    notindexed=entity_id,
    notindexed=entity_category,
    notindexed=country_id,
    tokenize=unicode61
);
