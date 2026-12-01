import type { D1Database } from "@cloudflare/workers-types";

export type AuditRunRow = {
    id: string;
    workspace_id: string;
    document_id: string;
    score: number;
    status: "PASS" | "WARNING" | "FAIL";
    completeness: "COMPLETE" | "PARTIAL";
    degraded_deps_json: string;
    created_by: string | null;
    trigger: "MANUAL" | "EVENT";
    evaluated_at: string;
};

export type AuditFindingRow = {
    id: string;
    audit_run_id: string;
    code: string;
    category: string;
    severity: "ERROR" | "WARNING" | "INFO";
    message: string;
    provision_id: string | null;
    related_document_id: string | null;
    related_provision_id: string | null;
    evidence: string;
    suggestion: string;
};

export async function insertAuditRunWithFindings(
    db: D1Database,
    run: AuditRunRow,
    findings: AuditFindingRow[],
): Promise<void> {
    await db
        .prepare(
            `INSERT INTO audit_runs
             (id, workspace_id, document_id, score, status, completeness, degraded_deps_json, created_by, trigger, evaluated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            run.id,
            run.workspace_id,
            run.document_id,
            run.score,
            run.status,
            run.completeness,
            run.degraded_deps_json,
            run.created_by,
            run.trigger,
            run.evaluated_at,
        )
        .run();

    for (const finding of findings) {
        await db
            .prepare(
                `INSERT INTO audit_findings
                 (id, audit_run_id, code, category, severity, message, provision_id, related_document_id, related_provision_id, evidence, suggestion)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
                finding.id,
                finding.audit_run_id,
                finding.code,
                finding.category,
                finding.severity,
                finding.message,
                finding.provision_id,
                finding.related_document_id,
                finding.related_provision_id,
                finding.evidence,
                finding.suggestion,
            )
            .run();
    }
}

export async function listAuditRunsForDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<AuditRunRow[]> {
    const res = await db
        .prepare(
            `SELECT * FROM audit_runs
             WHERE workspace_id = ? AND document_id = ?
             ORDER BY evaluated_at DESC, id DESC`,
        )
        .bind(workspaceId, documentId)
        .all<AuditRunRow>();

    return res.results;
}

export async function listFindingsForAuditRun(
    db: D1Database,
    auditRunId: string,
): Promise<AuditFindingRow[]> {
    const res = await db
        .prepare("SELECT * FROM audit_findings WHERE audit_run_id = ?")
        .bind(auditRunId)
        .all<AuditFindingRow>();

    return res.results;
}

export async function deleteAllAnalysisByWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await db.prepare("DELETE FROM audit_runs WHERE workspace_id = ?").bind(workspaceId).run();
}
