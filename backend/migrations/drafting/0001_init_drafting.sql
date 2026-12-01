CREATE TABLE IF NOT EXISTS legal_documents (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_number TEXT NOT NULL,
    normalized_number TEXT NOT NULL,
    title TEXT NOT NULL,
    document_type TEXT NOT NULL CHECK (document_type IN ('LAW', 'DECREE', 'CIRCULAR', 'RESOLUTION', 'DRAFT')),
    agency TEXT,
    issued_at TEXT,
    effective_from TEXT,
    effective_to TEXT,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'AMENDED', 'REPLACED', 'REPEALED')),
    etag_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_legal_documents_ws_num ON legal_documents(workspace_id, normalized_number);
CREATE INDEX IF NOT EXISTS idx_legal_documents_ws_status ON legal_documents(workspace_id, status, effective_from DESC);

CREATE TABLE IF NOT EXISTS provisions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES provisions(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('CHAPTER', 'SECTION', 'ARTICLE', 'CLAUSE', 'POINT')),
    code_label TEXT NOT NULL,
    ordinal_index INTEGER NOT NULL,
    heading TEXT,
    body_text TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_provisions_doc_order ON provisions(document_id, sort_order, ordinal_index);

CREATE TABLE IF NOT EXISTS draft_revisions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    commit_message TEXT NOT NULL,
    created_by TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_draft_revisions_doc ON draft_revisions(document_id, revision_number DESC);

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
