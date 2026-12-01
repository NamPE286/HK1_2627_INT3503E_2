import type { D1Database } from "@cloudflare/workers-types";

export type DocumentType = "LAW" | "DECREE" | "CIRCULAR" | "RESOLUTION" | "DRAFT";
export type DocumentStatus = "DRAFT" | "ACTIVE" | "AMENDED" | "REPLACED" | "REPEALED";
export type ProvisionLevel = "CHAPTER" | "SECTION" | "ARTICLE" | "CLAUSE" | "POINT";

export type LegalDocumentRow = {
    id: string;
    workspace_id: string;
    document_number: string;
    normalized_number: string;
    title: string;
    document_type: DocumentType;
    agency: string | null;
    issued_at: string | null;
    effective_from: string | null;
    effective_to: string | null;
    status: DocumentStatus;
    etag_version: number;
    created_at: string;
    updated_at: string | null;
};

export type ProvisionRow = {
    id: string;
    workspace_id: string;
    document_id: string;
    parent_id: string | null;
    level: ProvisionLevel;
    code_label: string;
    ordinal_index: number;
    heading: string | null;
    body_text: string;
    sort_order: number;
    created_at: string;
    updated_at: string | null;
};

export type DraftRevisionRow = {
    id: string;
    workspace_id: string;
    document_id: string;
    revision_number: number;
    commit_message: string;
    created_by: string;
    snapshot_json: string;
    created_at: string;
};

export async function listDocumentsInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<LegalDocumentRow[]> {
    const res = await db
        .prepare(
            `SELECT * FROM legal_documents
             WHERE workspace_id = ?
             ORDER BY effective_from DESC, created_at DESC, id ASC`,
        )
        .bind(workspaceId)
        .all<LegalDocumentRow>();

    return res.results;
}

export async function findDocumentById(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<LegalDocumentRow | null> {
    return db
        .prepare("SELECT * FROM legal_documents WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, documentId)
        .first<LegalDocumentRow>();
}

export async function insertDocument(db: D1Database, doc: LegalDocumentRow): Promise<void> {
    await db
        .prepare(
            `INSERT INTO legal_documents
             (id, workspace_id, document_number, normalized_number, title, document_type, agency,
              issued_at, effective_from, effective_to, status, etag_version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            doc.id,
            doc.workspace_id,
            doc.document_number,
            doc.normalized_number,
            doc.title,
            doc.document_type,
            doc.agency,
            doc.issued_at,
            doc.effective_from,
            doc.effective_to,
            doc.status,
            doc.etag_version,
            doc.created_at,
            doc.updated_at,
        )
        .run();
}

export async function updateDocumentRecord(db: D1Database, doc: LegalDocumentRow): Promise<void> {
    await db
        .prepare(
            `UPDATE legal_documents
             SET document_number = ?, normalized_number = ?, title = ?, document_type = ?,
                 agency = ?, issued_at = ?, effective_from = ?, effective_to = ?,
                 status = ?, etag_version = ?, updated_at = ?
             WHERE workspace_id = ? AND id = ?`,
        )
        .bind(
            doc.document_number,
            doc.normalized_number,
            doc.title,
            doc.document_type,
            doc.agency,
            doc.issued_at,
            doc.effective_from,
            doc.effective_to,
            doc.status,
            doc.etag_version,
            doc.updated_at,
            doc.workspace_id,
            doc.id,
        )
        .run();
}

export async function bumpDocumentEtag(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<number> {
    const now = new Date().toISOString();
    await db
        .prepare(
            `UPDATE legal_documents
             SET etag_version = etag_version + 1, updated_at = ?
             WHERE workspace_id = ? AND id = ?`,
        )
        .bind(now, workspaceId, documentId)
        .run();

    const row = await db
        .prepare("SELECT etag_version FROM legal_documents WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, documentId)
        .first<{ etag_version: number }>();

    return Number(row?.etag_version ?? 1);
}

export async function deleteDocumentRecord(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<boolean> {
    await db
        .prepare("DELETE FROM provisions WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
    await db
        .prepare("DELETE FROM draft_revisions WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
    const res = await db
        .prepare("DELETE FROM legal_documents WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, documentId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listProvisionsForDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<ProvisionRow[]> {
    const res = await db
        .prepare(
            `SELECT * FROM provisions
             WHERE workspace_id = ? AND document_id = ?
             ORDER BY sort_order ASC, ordinal_index ASC, id ASC`,
        )
        .bind(workspaceId, documentId)
        .all<ProvisionRow>();

    return res.results;
}

export async function listAllProvisionsInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<ProvisionRow[]> {
    const res = await db
        .prepare(
            `SELECT * FROM provisions
             WHERE workspace_id = ?
             ORDER BY document_id ASC, sort_order ASC, ordinal_index ASC, id ASC`,
        )
        .bind(workspaceId)
        .all<ProvisionRow>();

    return res.results;
}

export async function findProvisionById(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    provisionId: string,
): Promise<ProvisionRow | null> {
    return db
        .prepare("SELECT * FROM provisions WHERE workspace_id = ? AND document_id = ? AND id = ?")
        .bind(workspaceId, documentId, provisionId)
        .first<ProvisionRow>();
}

export async function insertProvision(db: D1Database, provision: ProvisionRow): Promise<void> {
    await db
        .prepare(
            `INSERT INTO provisions
             (id, workspace_id, document_id, parent_id, level, code_label, ordinal_index, heading, body_text, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            provision.id,
            provision.workspace_id,
            provision.document_id,
            provision.parent_id,
            provision.level,
            provision.code_label,
            provision.ordinal_index,
            provision.heading,
            provision.body_text,
            provision.sort_order,
            provision.created_at,
            provision.updated_at,
        )
        .run();
}

export async function updateProvisionRecord(db: D1Database, provision: ProvisionRow): Promise<void> {
    await db
        .prepare(
            `UPDATE provisions
             SET parent_id = ?, code_label = ?, ordinal_index = ?, heading = ?, body_text = ?, sort_order = ?, updated_at = ?
             WHERE workspace_id = ? AND document_id = ? AND id = ?`,
        )
        .bind(
            provision.parent_id,
            provision.code_label,
            provision.ordinal_index,
            provision.heading,
            provision.body_text,
            provision.sort_order,
            provision.updated_at,
            provision.workspace_id,
            provision.document_id,
            provision.id,
        )
        .run();
}

export async function deleteProvisionRecord(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    provisionId: string,
): Promise<boolean> {
    await db
        .prepare("DELETE FROM provisions WHERE workspace_id = ? AND document_id = ? AND parent_id = ?")
        .bind(workspaceId, documentId, provisionId)
        .run();
    const res = await db
        .prepare("DELETE FROM provisions WHERE workspace_id = ? AND document_id = ? AND id = ?")
        .bind(workspaceId, documentId, provisionId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listRevisionsForDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<DraftRevisionRow[]> {
    const res = await db
        .prepare(
            `SELECT * FROM draft_revisions
             WHERE workspace_id = ? AND document_id = ?
             ORDER BY revision_number DESC`,
        )
        .bind(workspaceId, documentId)
        .all<DraftRevisionRow>();

    return res.results;
}

export async function insertDraftRevision(db: D1Database, revision: DraftRevisionRow): Promise<void> {
    await db
        .prepare(
            `INSERT INTO draft_revisions
             (id, workspace_id, document_id, revision_number, commit_message, created_by, snapshot_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            revision.id,
            revision.workspace_id,
            revision.document_id,
            revision.revision_number,
            revision.commit_message,
            revision.created_by,
            revision.snapshot_json,
            revision.created_at,
        )
        .run();
}

export async function deleteAllDraftingByWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await db.prepare("DELETE FROM draft_revisions WHERE workspace_id = ?").bind(workspaceId).run();
    await db.prepare("DELETE FROM provisions WHERE workspace_id = ?").bind(workspaceId).run();
    await db.prepare("DELETE FROM legal_documents WHERE workspace_id = ?").bind(workspaceId).run();
}
