CREATE TABLE IF NOT EXISTS local_document_refs (
    document_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'DRAFT',
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_local_doc_refs_ws ON local_document_refs(workspace_id);

CREATE TABLE IF NOT EXISTS local_provision_refs (
    provision_id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    code_label TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_local_prov_refs_ws ON local_provision_refs(workspace_id, document_id);

CREATE TABLE IF NOT EXISTS document_relations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    source_document_id TEXT NOT NULL,
    target_document_id TEXT NOT NULL,
    relation_type TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'PARTIAL' CHECK (scope IN ('FULL', 'PARTIAL', 'UNKNOWN')),
    effective_date TEXT,
    evidence_text TEXT,
    status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED', 'CANDIDATE', 'CONFLICT')),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_relations_ws ON document_relations(workspace_id);
CREATE INDEX IF NOT EXISTS idx_doc_relations_src ON document_relations(workspace_id, source_document_id);
CREATE INDEX IF NOT EXISTS idx_doc_relations_tgt ON document_relations(workspace_id, target_document_id);

CREATE TABLE IF NOT EXISTS provision_relations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    source_document_id TEXT NOT NULL,
    source_provision_id TEXT NOT NULL,
    target_document_id TEXT NOT NULL,
    target_provision_id TEXT,
    relation_type TEXT NOT NULL,
    effective_date TEXT,
    evidence_text TEXT,
    status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED', 'CANDIDATE', 'CONFLICT')),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prov_relations_ws ON provision_relations(workspace_id);

CREATE TABLE IF NOT EXISTS sanction_change_edges (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    source_document_id TEXT NOT NULL,
    target_document_id TEXT NOT NULL,
    violation_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('INCREASED', 'DECREASED', 'ADDED', 'REPEALED', 'UNCHANGED')),
    delta_percent REAL,
    summary TEXT NOT NULL,
    old_fine_min INTEGER,
    old_fine_max INTEGER,
    new_fine_min INTEGER,
    new_fine_max INTEGER,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sanction_edges_ws ON sanction_change_edges(workspace_id);

CREATE TABLE IF NOT EXISTS traffic_violations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    canonical_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    location TEXT,
    core_conditions TEXT,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_violations_ws ON traffic_violations(workspace_id);

CREATE TABLE IF NOT EXISTS rule_lineages (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    violation_id TEXT NOT NULL REFERENCES traffic_violations(id) ON DELETE CASCADE,
    subject_context TEXT NOT NULL,
    vehicle_type TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lineages_violation ON rule_lineages(violation_id);

CREATE TABLE IF NOT EXISTS violation_rules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    lineage_id TEXT NOT NULL REFERENCES rule_lineages(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL,
    provision_id TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'REPEALED', 'NOT_YET_EFFECTIVE')),
    created_at TEXT NOT NULL,
    CHECK (effective_to IS NULL OR effective_from <= effective_to)
);

CREATE INDEX IF NOT EXISTS idx_rules_lineage ON violation_rules(lineage_id, effective_from);

CREATE TABLE IF NOT EXISTS sanctions (
    id TEXT PRIMARY KEY,
    violation_rule_id TEXT NOT NULL UNIQUE REFERENCES violation_rules(id) ON DELETE CASCADE,
    fine_min INTEGER NOT NULL CHECK (fine_min >= 0),
    fine_max INTEGER NOT NULL CHECK (fine_max >= 0),
    currency TEXT NOT NULL DEFAULT 'VND',
    point_deduction_applicability TEXT NOT NULL CHECK (point_deduction_applicability IN ('APPLIES', 'NOT_APPLICABLE', 'UNKNOWN')),
    points_deducted INTEGER,
    remedial_measures_json TEXT NOT NULL DEFAULT '[]',
    CHECK (point_deduction_applicability != 'NOT_APPLICABLE' OR points_deducted IS NULL)
);

CREATE TABLE IF NOT EXISTS sanction_effects (
    id TEXT PRIMARY KEY,
    sanction_id TEXT NOT NULL REFERENCES sanctions(id) ON DELETE CASCADE,
    effect_type TEXT NOT NULL CHECK (effect_type IN ('LICENSE_SUSPENSION', 'LICENSE_POINT_DEDUCTION', 'VEHICLE_CONFISCATION', 'OTHER')),
    duration_min_months INTEGER,
    duration_max_months INTEGER,
    details TEXT
);

CREATE TABLE IF NOT EXISTS change_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    lineage_id TEXT NOT NULL REFERENCES rule_lineages(id) ON DELETE CASCADE,
    from_rule_id TEXT,
    to_rule_id TEXT,
    change_type TEXT NOT NULL,
    effective_date TEXT NOT NULL,
    semantic_diff_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    route TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_location TEXT,
    response_body TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);
