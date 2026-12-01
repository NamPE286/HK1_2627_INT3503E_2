import type { D1Database } from "@cloudflare/workers-types";
import type { WorkerEnv } from "../../env";
import { createUuid } from "../../shared/crypto";
import { badRequest, notFound, serviceUnavailable } from "../../shared/problem";
import { exportWorkspaceDraftingSnapshot } from "../drafting/drafting.service";
import { exportWorkspaceGraphSnapshot } from "../graph/graph.service";
import {
    deleteAllAnalysisByWorkspace,
    insertAuditRunWithFindings,
    listAuditRunsForDocument,
    listFindingsForAuditRun,
    type AuditFindingRow,
    type AuditRunRow,
} from "./analysis.repository";
import type {
    AnalysisDocument,
    AnalysisProvision,
    LogicAuditFinding,
    WorkspaceAnalysisSnapshot,
} from "./engine/analysis.types";
import { analyzeImpactScope } from "./engine/impact-scope";
import { runLogicAudit } from "./engine/logic-audit";

export type ApiAuditFinding = {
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

export type ApiLogicAuditReportV1 = {
    document_id: string;
    score: number;
    status: "PASS" | "WARNING" | "FAIL";
    completeness: "COMPLETE" | "PARTIAL";
    degraded_dependencies: string[];
    findings: ApiAuditFinding[];
    evaluated_at: string;
};

export type ApiLogicAuditReportV2 = {
    document_id: string;
    score: number;
    status: "PASS" | "WARNING" | "FAIL";
    completeness: "COMPLETE" | "PARTIAL";
    degraded_dependencies: string[];
    summary_metrics: {
        total_findings: number;
        error_count: number;
        warning_count: number;
        info_count: number;
    };
    by_category: Record<string, ApiAuditFinding[]>;
    evaluated_at: string;
};

export type ApiAuditRunReport = ApiLogicAuditReportV2 & {
    audit_run_id: string;
    created_by: string | null;
    trigger: "MANUAL" | "EVENT";
};

function mapProvisionLevel(level: string): string {
    if (level === "CLAUSE") {
        return "PARAGRAPH";
    }

    return level;
}

function extractNumberToken(codeLabel: string, ordinalIndex: number): string {
    const match = codeLabel.match(/(?:Điều|Khoản|Điểm|Chương|Mục)\s+([^\s.:]+)/i);

    return match?.[1] ?? String(ordinalIndex);
}

function toApiFinding(finding: LogicAuditFinding): ApiAuditFinding {
    return {
        code: finding.code,
        category: finding.category,
        severity: finding.severity,
        message: finding.message,
        provision_id: finding.provisionId,
        related_document_id: finding.relatedDocumentId,
        related_provision_id: finding.relatedProvisionId,
        evidence: finding.evidence ?? "",
        suggestion: finding.suggestion,
    };
}

function groupFindingsByCategory(findings: readonly ApiAuditFinding[]): Record<string, ApiAuditFinding[]> {
    const grouped: Record<string, ApiAuditFinding[]> = {};

    for (const finding of findings) {
        if (!grouped[finding.category]) {
            grouped[finding.category] = [];
        }

        grouped[finding.category].push(finding);
    }

    return grouped;
}

async function buildSnapshotFromServices(
    env: WorkerEnv,
    workspaceId: string,
    allowPartialGraphFallback: boolean,
): Promise<{
    snapshot: WorkspaceAnalysisSnapshot;
    completeness: "COMPLETE" | "PARTIAL";
    degradedDependencies: string[];
}> {
    const drafting = await exportWorkspaceDraftingSnapshot(env.DRAFTING_DB, workspaceId);

    let graph: Awaited<ReturnType<typeof exportWorkspaceGraphSnapshot>> | null = null;
    const degradedDependencies: string[] = [];

    try {
        graph = await exportWorkspaceGraphSnapshot(env.GRAPH_DB, workspaceId);
    } catch {
        if (!allowPartialGraphFallback) {
            throw serviceUnavailable("knowledge-graph-service is temporarily unavailable.");
        }

        degradedDependencies.push("knowledge-graph-service");
    }

    const documents: AnalysisDocument[] = drafting.documents.map((doc) => ({
        id: doc.id,
        title: doc.title,
        documentNumber: doc.document_number,
        normalizedNumber: doc.normalized_number,
        documentType: doc.document_type,
        agency: doc.agency,
        issuedAt: doc.issued_at,
        effectiveFrom: doc.effective_from,
        isManual: true,
    }));

    const provById = new Map(drafting.provisions.map((p) => [p.id, p]));

    const provisions: AnalysisProvision[] = drafting.provisions.map((prov) => {
        const mappedLevel = mapProvisionLevel(prov.level);
        const numberToken = extractNumberToken(prov.code_label, prov.ordinal_index);
        let articleNo: string | null = mappedLevel === "ARTICLE" ? numberToken : null;
        let paragraphNo: string | null = mappedLevel === "PARAGRAPH" ? numberToken : null;
        const pointNo: string | null = mappedLevel === "POINT" ? numberToken : null;

        let cursor = prov.parent_id ? provById.get(prov.parent_id) : undefined;

        while (cursor) {
            const parentLevel = mapProvisionLevel(cursor.level);
            const parentToken = extractNumberToken(cursor.code_label, cursor.ordinal_index);

            if (parentLevel === "PARAGRAPH" && !paragraphNo) {
                paragraphNo = parentToken;
            }

            if (parentLevel === "ARTICLE" && !articleNo) {
                articleNo = parentToken;
            }

            cursor = cursor.parent_id ? provById.get(cursor.parent_id) : undefined;
        }

        return {
            id: prov.id,
            documentId: prov.document_id,
            parentId: prov.parent_id,
            ordinal: prov.sort_order,
            level: mappedLevel,
            number: numberToken,
            title: prov.heading,
            text: prov.body_text,
            articleNo,
            paragraphNo,
            pointNo,
        };
    });

    const snapshot: WorkspaceAnalysisSnapshot = {
        workspaceId,
        documents,
        provisions,
        documentRelations: (graph?.documentRelations ?? []).map((rel) => ({
            id: rel.id,
            fromDocumentId: rel.source_document_id,
            toDocumentId: rel.target_document_id,
            relationType: rel.relation_type,
            scope: rel.scope,
            verificationStatus: rel.status,
            sourceMode: "MANUAL",
            note: rel.evidence_text,
        })),
        provisionRelations: (graph?.provisionRelations ?? []).map((rel) => ({
            id: rel.id,
            fromDocumentId: rel.source_document_id,
            fromProvisionId: rel.source_provision_id,
            toDocumentId: rel.target_document_id,
            toProvisionId: rel.target_provision_id,
            relationType: rel.relation_type,
            verificationStatus: rel.status,
            evidenceText: rel.evidence_text ?? "",
            effectiveFrom: rel.effective_date,
            sourceMode: "MANUAL",
        })),
        sanctionEdges: (graph?.sanctionEdges ?? []).map((edge) => ({
            id: edge.id,
            fromDocumentId: edge.source_document_id,
            toDocumentId: edge.target_document_id,
            fromProvisionId: null,
            toProvisionId: null,
            behaviorSummary: edge.summary,
            changeType: edge.direction === "INCREASED" ? "ESCALATED" : edge.direction,
            oldPenaltyText: null,
            newPenaltyText: null,
            oldFineMin: edge.old_fine_min,
            oldFineMax: edge.old_fine_max,
            newFineMin: edge.new_fine_min,
            newFineMax: edge.new_fine_max,
            severityDeltaPercent: edge.delta_percent,
            note: edge.summary,
            sourceMode: "MANUAL",
        })),
    };

    return {
        snapshot,
        completeness: degradedDependencies.length > 0 ? "PARTIAL" : "COMPLETE",
        degradedDependencies,
    };
}

export async function runDocumentAuditV1(
    env: WorkerEnv,
    workspaceId: string,
    documentId: string,
): Promise<ApiLogicAuditReportV1> {
    const { snapshot, completeness, degradedDependencies } = await buildSnapshotFromServices(env, workspaceId, true);
    const report = runLogicAudit(snapshot, documentId);

    if (!report) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }

    return {
        document_id: report.documentId,
        score: report.summary.score,
        status: report.summary.status,
        completeness,
        degraded_dependencies: degradedDependencies,
        findings: report.findings.map(toApiFinding),
        evaluated_at: report.checkedAt,
    };
}

export async function runDocumentAuditV2(
    env: WorkerEnv,
    workspaceId: string,
    documentId: string,
): Promise<ApiLogicAuditReportV2> {
    const v1 = await runDocumentAuditV1(env, workspaceId, documentId);
    const errorCount = v1.findings.filter((f) => f.severity === "ERROR").length;
    const warningCount = v1.findings.filter((f) => f.severity === "WARNING").length;
    const infoCount = v1.findings.filter((f) => f.severity === "INFO").length;

    return {
        document_id: v1.document_id,
        score: v1.score,
        status: v1.status,
        completeness: v1.completeness,
        degraded_dependencies: v1.degraded_dependencies,
        summary_metrics: {
            total_findings: v1.findings.length,
            error_count: errorCount,
            warning_count: warningCount,
            info_count: infoCount,
        },
        by_category: groupFindingsByCategory(v1.findings),
        evaluated_at: v1.evaluated_at,
    };
}

export async function createPersistedAuditRun(
    env: WorkerEnv,
    workspaceId: string,
    documentId: string,
    createdBy: string | null,
    trigger: "MANUAL" | "EVENT" = "MANUAL",
): Promise<ApiAuditRunReport> {
    const v1 = await runDocumentAuditV1(env, workspaceId, documentId);
    const auditRunId = createUuid();

    const runRow: AuditRunRow = {
        id: auditRunId,
        workspace_id: workspaceId,
        document_id: documentId,
        score: v1.score,
        status: v1.status,
        completeness: v1.completeness,
        degraded_deps_json: JSON.stringify(v1.degraded_dependencies),
        created_by: createdBy,
        trigger,
        evaluated_at: v1.evaluated_at,
    };

    const findingRows: AuditFindingRow[] = v1.findings.map((finding) => ({
        id: createUuid(),
        audit_run_id: auditRunId,
        code: finding.code,
        category: finding.category,
        severity: finding.severity,
        message: finding.message,
        provision_id: finding.provision_id,
        related_document_id: finding.related_document_id,
        related_provision_id: finding.related_provision_id,
        evidence: finding.evidence,
        suggestion: finding.suggestion,
    }));

    await insertAuditRunWithFindings(env.ANALYSIS_DB, runRow, findingRows);

    const errorCount = v1.findings.filter((f) => f.severity === "ERROR").length;
    const warningCount = v1.findings.filter((f) => f.severity === "WARNING").length;
    const infoCount = v1.findings.filter((f) => f.severity === "INFO").length;

    return {
        audit_run_id: auditRunId,
        created_by: createdBy,
        trigger,
        document_id: v1.document_id,
        score: v1.score,
        status: v1.status,
        completeness: v1.completeness,
        degraded_dependencies: v1.degraded_dependencies,
        summary_metrics: {
            total_findings: v1.findings.length,
            error_count: errorCount,
            warning_count: warningCount,
            info_count: infoCount,
        },
        by_category: groupFindingsByCategory(v1.findings),
        evaluated_at: v1.evaluated_at,
    };
}

export async function listPersistedAuditRuns(
    env: WorkerEnv,
    workspaceId: string,
    documentId: string,
): Promise<Array<ApiAuditRunReport & { id: string }>> {
    const runs = await listAuditRunsForDocument(env.ANALYSIS_DB, workspaceId, documentId);
    const reports: Array<ApiAuditRunReport & { id: string }> = [];

    for (const run of runs) {
        const findingRows = await listFindingsForAuditRun(env.ANALYSIS_DB, run.id);
        const findings: ApiAuditFinding[] = findingRows.map((row) => ({
            code: row.code,
            category: row.category,
            severity: row.severity,
            message: row.message,
            provision_id: row.provision_id,
            related_document_id: row.related_document_id,
            related_provision_id: row.related_provision_id,
            evidence: row.evidence,
            suggestion: row.suggestion,
        }));

        reports.push({
            id: run.id,
            audit_run_id: run.id,
            created_by: run.created_by,
            trigger: run.trigger,
            document_id: run.document_id,
            score: run.score,
            status: run.status,
            completeness: run.completeness,
            degraded_dependencies: JSON.parse(run.degraded_deps_json) as string[],
            summary_metrics: {
                total_findings: findings.length,
                error_count: findings.filter((f) => f.severity === "ERROR").length,
                warning_count: findings.filter((f) => f.severity === "WARNING").length,
                info_count: findings.filter((f) => f.severity === "INFO").length,
            },
            by_category: groupFindingsByCategory(findings),
            evaluated_at: run.evaluated_at,
        });
    }

    return reports;
}

export async function runDocumentImpactScope(
    env: WorkerEnv,
    workspaceId: string,
    documentId: string,
    maxDepthRaw?: string,
) {
    const maxDepth = maxDepthRaw !== undefined ? Number(maxDepthRaw) : 3;

    if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 5) {
        throw badRequest("max_depth must be an integer between 1 and 5.", [
            { field: "max_depth", message: "Expected integer 1-5" },
        ]);
    }

    const { snapshot } = await buildSnapshotFromServices(env, workspaceId, false);
    const report = analyzeImpactScope(snapshot, documentId, maxDepth);

    if (!report) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }

    const rawGraph = await exportWorkspaceGraphSnapshot(env.GRAPH_DB, workspaceId);
    const edgeById = new Map(rawGraph.sanctionEdges.map((edge) => [edge.id, edge]));

    return {
        document_id: report.documentId,
        max_depth: report.maxDepth,
        risk_level: report.summary.riskLevel,
        direct_impacts: report.directImpacts.map((item) => ({
            target_document_id: item.documentId,
            document_number: item.documentNumber ?? item.documentId,
            relation_type: item.relationType,
            scope: item.scope,
        })),
        indirect_impacts: report.indirectImpacts.map((item) => ({
            target_document_id: item.documentId,
            document_number: item.documentNumber ?? item.documentId,
            depth: item.depth,
            impact_path: item.impactPath,
            reason: item.reason,
        })),
        affected_provisions: report.affectedProvisions.map((item) => ({
            provision_id: item.toProvisionId ?? item.fromProvisionId,
            document_id: item.toDocumentId,
            relation_type: item.relationType,
        })),
        sanction_shifts: report.sanctionShifts.map((edge) => {
            const raw = edgeById.get(edge.id);

            return {
                id: edge.id,
                workspace_id: workspaceId,
                source_document_id: edge.fromDocumentId,
                target_document_id: edge.toDocumentId,
                violation_id: raw?.violation_id ?? edge.id,
                direction: raw?.direction ?? "INCREASED",
                delta_percent: edge.severityDeltaPercent,
                summary: edge.behaviorSummary,
            };
        }),
        affected_subjects: report.affectedSubjects,
        unresolved_frontier: report.unresolvedFrontier.map((item) => item.citation),
        synchronization_checklist: report.synchronizationChecklist.map((item) => ({
            priority: item.priority,
            target_document_number: item.targetLabel || null,
            action: item.action,
        })),
    };
}

export async function computeWorkspaceAuditSummary(env: WorkerEnv, workspaceId: string) {
    const { snapshot } = await buildSnapshotFromServices(env, workspaceId, true);
    let totalErrors = 0;
    let totalWarnings = 0;
    let totalScore = 0;
    const documents = [];

    for (const doc of snapshot.documents) {
        const report = runLogicAudit(snapshot, doc.id);

        if (!report) {
            continue;
        }

        totalErrors += report.summary.errorCount;
        totalWarnings += report.summary.warningCount;
        totalScore += report.summary.score;

        documents.push({
            document_id: doc.id,
            document_number: doc.documentNumber ?? doc.id,
            score: report.summary.score,
            status: report.summary.status,
            error_count: report.summary.errorCount,
            warning_count: report.summary.warningCount,
        });
    }

    const averageScore = documents.length > 0 ? Math.round((totalScore / documents.length) * 100) / 100 : 100;

    return {
        workspace_id: workspaceId,
        total_documents: documents.length,
        total_errors: totalErrors,
        total_warnings: totalWarnings,
        average_score: averageScore,
        documents,
        updated_at: new Date().toISOString(),
    };
}

export async function deleteAnalysisDataForWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await deleteAllAnalysisByWorkspace(db, workspaceId);
}
