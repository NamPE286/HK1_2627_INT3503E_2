CREATE TABLE IF NOT EXISTS audit_runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    score INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PASS', 'WARNING', 'FAIL')),
    completeness TEXT NOT NULL CHECK (completeness IN ('COMPLETE', 'PARTIAL')),
    degraded_deps_json TEXT NOT NULL DEFAULT '[]',
    created_by TEXT,
    trigger TEXT NOT NULL DEFAULT 'MANUAL' CHECK (trigger IN ('MANUAL', 'EVENT')),
    evaluated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_runs_doc ON audit_runs(workspace_id, document_id, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS audit_findings (
    id TEXT PRIMARY KEY,
    audit_run_id TEXT NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('ERROR', 'WARNING', 'INFO')),
    message TEXT NOT NULL,
    provision_id TEXT,
    related_document_id TEXT,
    related_provision_id TEXT,
    evidence TEXT NOT NULL DEFAULT '',
    suggestion TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_audit_findings_run ON audit_findings(audit_run_id);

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
