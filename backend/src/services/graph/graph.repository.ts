import type { D1Database } from "@cloudflare/workers-types";

export type LocalDocumentRefRow = {
    document_id: string;
    workspace_id: string;
    document_number: string;
    status: string;
    updated_at: string;
};

export type LocalProvisionRefRow = {
    provision_id: string;
    document_id: string;
    workspace_id: string;
    code_label: string;
    updated_at: string;
};

export type DocumentRelationRow = {
    id: string;
    workspace_id: string;
    source_document_id: string;
    target_document_id: string;
    relation_type: string;
    scope: "FULL" | "PARTIAL" | "UNKNOWN";
    effective_date: string | null;
    evidence_text: string | null;
    status: "ACCEPTED" | "CANDIDATE" | "CONFLICT";
    created_at: string;
};

export type ProvisionRelationRow = {
    id: string;
    workspace_id: string;
    source_document_id: string;
    source_provision_id: string;
    target_document_id: string;
    target_provision_id: string | null;
    relation_type: string;
    effective_date: string | null;
    evidence_text: string | null;
    status: "ACCEPTED" | "CANDIDATE" | "CONFLICT";
    created_at: string;
};

export type SanctionChangeEdgeRow = {
    id: string;
    workspace_id: string;
    source_document_id: string;
    target_document_id: string;
    violation_id: string;
    direction: "INCREASED" | "DECREASED" | "ADDED" | "REPEALED" | "UNCHANGED";
    delta_percent: number | null;
    summary: string;
    old_fine_min: number | null;
    old_fine_max: number | null;
    new_fine_min: number | null;
    new_fine_max: number | null;
    created_at: string;
};

export type TrafficViolationRow = {
    id: string;
    workspace_id: string;
    canonical_name: string;
    action: string;
    target: string | null;
    location: string | null;
    core_conditions: string | null;
    aliases_json: string;
    created_at: string;
};

export type RuleLineageRow = {
    id: string;
    workspace_id: string;
    violation_id: string;
    subject_context: string;
    vehicle_type: string;
    created_at: string;
};

export type ViolationRuleRow = {
    id: string;
    workspace_id: string;
    lineage_id: string;
    document_id: string;
    provision_id: string;
    effective_from: string;
    effective_to: string | null;
    status: "ACTIVE" | "SUPERSEDED" | "REPEALED" | "NOT_YET_EFFECTIVE";
    created_at: string;
};

export type SanctionRow = {
    id: string;
    violation_rule_id: string;
    fine_min: number;
    fine_max: number;
    currency: string;
    point_deduction_applicability: "APPLIES" | "NOT_APPLICABLE" | "UNKNOWN";
    points_deducted: number | null;
    remedial_measures_json: string;
};

export type SanctionEffectRow = {
    id: string;
    sanction_id: string;
    effect_type: "LICENSE_SUSPENSION" | "LICENSE_POINT_DEDUCTION" | "VEHICLE_CONFISCATION" | "OTHER";
    duration_min_months: number | null;
    duration_max_months: number | null;
    details: string | null;
};

export type ChangeEventRow = {
    id: string;
    workspace_id: string;
    lineage_id: string;
    from_rule_id: string | null;
    to_rule_id: string | null;
    change_type: string;
    effective_date: string;
    semantic_diff_json: string;
    created_at: string;
};

export async function upsertLocalDocumentRef(db: D1Database, ref: LocalDocumentRefRow): Promise<void> {
    await db
        .prepare(
            `INSERT OR REPLACE INTO local_document_refs (document_id, workspace_id, document_number, status, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(ref.document_id, ref.workspace_id, ref.document_number, ref.status, ref.updated_at)
        .run();
}

export async function upsertLocalProvisionRef(db: D1Database, ref: LocalProvisionRefRow): Promise<void> {
    await db
        .prepare(
            `INSERT OR REPLACE INTO local_provision_refs (provision_id, document_id, workspace_id, code_label, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(ref.provision_id, ref.document_id, ref.workspace_id, ref.code_label, ref.updated_at)
        .run();
}

export async function findLocalDocumentRef(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<LocalDocumentRefRow | null> {
    return db
        .prepare("SELECT * FROM local_document_refs WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .first<LocalDocumentRefRow>();
}

export async function findLocalProvisionRef(
    db: D1Database,
    workspaceId: string,
    provisionId: string,
): Promise<LocalProvisionRefRow | null> {
    return db
        .prepare("SELECT * FROM local_provision_refs WHERE workspace_id = ? AND provision_id = ?")
        .bind(workspaceId, provisionId)
        .first<LocalProvisionRefRow>();
}

export async function listLocalDocumentRefs(db: D1Database, workspaceId: string): Promise<LocalDocumentRefRow[]> {
    const res = await db
        .prepare("SELECT * FROM local_document_refs WHERE workspace_id = ? ORDER BY document_number ASC")
        .bind(workspaceId)
        .all<LocalDocumentRefRow>();

    return res.results;
}

export async function listDocumentRelationsInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<DocumentRelationRow[]> {
    const res = await db
        .prepare("SELECT * FROM document_relations WHERE workspace_id = ? ORDER BY created_at ASC, id ASC")
        .bind(workspaceId)
        .all<DocumentRelationRow>();

    return res.results;
}

export async function upsertDocumentRelationRow(
    db: D1Database,
    row: DocumentRelationRow,
): Promise<boolean> {
    const existing = await db
        .prepare("SELECT id FROM document_relations WHERE workspace_id = ? AND id = ?")
        .bind(row.workspace_id, row.id)
        .first<{ id: string }>();

    await db
        .prepare(
            `INSERT OR REPLACE INTO document_relations
             (id, workspace_id, source_document_id, target_document_id, relation_type, scope, effective_date, evidence_text, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.workspace_id,
            row.source_document_id,
            row.target_document_id,
            row.relation_type,
            row.scope,
            row.effective_date,
            row.evidence_text,
            row.status,
            row.created_at,
        )
        .run();

    return !existing;
}

export async function deleteDocumentRelationRow(
    db: D1Database,
    workspaceId: string,
    relationId: string,
): Promise<boolean> {
    const res = await db
        .prepare("DELETE FROM document_relations WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, relationId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listProvisionRelationsInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<ProvisionRelationRow[]> {
    const res = await db
        .prepare("SELECT * FROM provision_relations WHERE workspace_id = ? ORDER BY created_at ASC, id ASC")
        .bind(workspaceId)
        .all<ProvisionRelationRow>();

    return res.results;
}

export async function upsertProvisionRelationRow(
    db: D1Database,
    row: ProvisionRelationRow,
): Promise<boolean> {
    const existing = await db
        .prepare("SELECT id FROM provision_relations WHERE workspace_id = ? AND id = ?")
        .bind(row.workspace_id, row.id)
        .first<{ id: string }>();

    await db
        .prepare(
            `INSERT OR REPLACE INTO provision_relations
             (id, workspace_id, source_document_id, source_provision_id, target_document_id, target_provision_id, relation_type, effective_date, evidence_text, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.workspace_id,
            row.source_document_id,
            row.source_provision_id,
            row.target_document_id,
            row.target_provision_id,
            row.relation_type,
            row.effective_date,
            row.evidence_text,
            row.status,
            row.created_at,
        )
        .run();

    return !existing;
}

export async function deleteProvisionRelationRow(
    db: D1Database,
    workspaceId: string,
    relationId: string,
): Promise<boolean> {
    const res = await db
        .prepare("DELETE FROM provision_relations WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, relationId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listSanctionEdgesInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<SanctionChangeEdgeRow[]> {
    const res = await db
        .prepare("SELECT * FROM sanction_change_edges WHERE workspace_id = ? ORDER BY created_at ASC, id ASC")
        .bind(workspaceId)
        .all<SanctionChangeEdgeRow>();

    return res.results;
}

export async function upsertSanctionEdgeRow(
    db: D1Database,
    row: SanctionChangeEdgeRow,
): Promise<boolean> {
    const existing = await db
        .prepare("SELECT id FROM sanction_change_edges WHERE workspace_id = ? AND id = ?")
        .bind(row.workspace_id, row.id)
        .first<{ id: string }>();

    await db
        .prepare(
            `INSERT OR REPLACE INTO sanction_change_edges
             (id, workspace_id, source_document_id, target_document_id, violation_id, direction, delta_percent, summary, old_fine_min, old_fine_max, new_fine_min, new_fine_max, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.workspace_id,
            row.source_document_id,
            row.target_document_id,
            row.violation_id,
            row.direction,
            row.delta_percent,
            row.summary,
            row.old_fine_min,
            row.old_fine_max,
            row.new_fine_min,
            row.new_fine_max,
            row.created_at,
        )
        .run();

    return !existing;
}

export async function deleteSanctionEdgeRow(
    db: D1Database,
    workspaceId: string,
    edgeId: string,
): Promise<boolean> {
    const res = await db
        .prepare("DELETE FROM sanction_change_edges WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, edgeId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listViolationsInWorkspace(
    db: D1Database,
    workspaceId: string,
): Promise<TrafficViolationRow[]> {
    const res = await db
        .prepare("SELECT * FROM traffic_violations WHERE workspace_id = ? ORDER BY canonical_name ASC, id ASC")
        .bind(workspaceId)
        .all<TrafficViolationRow>();

    return res.results;
}

export async function findViolationById(
    db: D1Database,
    workspaceId: string,
    violationId: string,
): Promise<TrafficViolationRow | null> {
    return db
        .prepare("SELECT * FROM traffic_violations WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, violationId)
        .first<TrafficViolationRow>();
}

export async function insertViolationRow(db: D1Database, row: TrafficViolationRow): Promise<void> {
    await db
        .prepare(
            `INSERT INTO traffic_violations
             (id, workspace_id, canonical_name, action, target, location, core_conditions, aliases_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.workspace_id,
            row.canonical_name,
            row.action,
            row.target,
            row.location,
            row.core_conditions,
            row.aliases_json,
            row.created_at,
        )
        .run();
}

export async function updateViolationRow(db: D1Database, row: TrafficViolationRow): Promise<void> {
    await db
        .prepare(
            `UPDATE traffic_violations
             SET canonical_name = ?, action = ?, target = ?, location = ?, core_conditions = ?, aliases_json = ?
             WHERE workspace_id = ? AND id = ?`,
        )
        .bind(
            row.canonical_name,
            row.action,
            row.target,
            row.location,
            row.core_conditions,
            row.aliases_json,
            row.workspace_id,
            row.id,
        )
        .run();
}

export async function deleteViolationRow(
    db: D1Database,
    workspaceId: string,
    violationId: string,
): Promise<boolean> {
    const res = await db
        .prepare("DELETE FROM traffic_violations WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, violationId)
        .run();

    return (res.meta?.changes ?? 0) > 0;
}

export async function listLineagesForViolation(
    db: D1Database,
    workspaceId: string,
    violationId: string,
): Promise<RuleLineageRow[]> {
    const res = await db
        .prepare("SELECT * FROM rule_lineages WHERE workspace_id = ? AND violation_id = ? ORDER BY vehicle_type ASC")
        .bind(workspaceId, violationId)
        .all<RuleLineageRow>();

    return res.results;
}

export async function findLineageById(
    db: D1Database,
    workspaceId: string,
    lineageId: string,
): Promise<RuleLineageRow | null> {
    return db
        .prepare("SELECT * FROM rule_lineages WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, lineageId)
        .first<RuleLineageRow>();
}

export async function insertRuleLineageRow(db: D1Database, row: RuleLineageRow): Promise<void> {
    await db
        .prepare(
            `INSERT OR IGNORE INTO rule_lineages (id, workspace_id, violation_id, subject_context, vehicle_type, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(row.id, row.workspace_id, row.violation_id, row.subject_context, row.vehicle_type, row.created_at)
        .run();
}

export async function listRulesForLineage(
    db: D1Database,
    workspaceId: string,
    lineageId: string,
): Promise<ViolationRuleRow[]> {
    const res = await db
        .prepare("SELECT * FROM violation_rules WHERE workspace_id = ? AND lineage_id = ? ORDER BY effective_from ASC, id ASC")
        .bind(workspaceId, lineageId)
        .all<ViolationRuleRow>();

    return res.results;
}

export async function insertViolationRuleWithSanction(
    db: D1Database,
    rule: ViolationRuleRow,
    sanction: SanctionRow,
    effects: SanctionEffectRow[],
): Promise<void> {
    await db
        .prepare(
            `INSERT INTO violation_rules
             (id, workspace_id, lineage_id, document_id, provision_id, effective_from, effective_to, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            rule.id,
            rule.workspace_id,
            rule.lineage_id,
            rule.document_id,
            rule.provision_id,
            rule.effective_from,
            rule.effective_to,
            rule.status,
            rule.created_at,
        )
        .run();

    await db
        .prepare(
            `INSERT INTO sanctions
             (id, violation_rule_id, fine_min, fine_max, currency, point_deduction_applicability, points_deducted, remedial_measures_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            sanction.id,
            sanction.violation_rule_id,
            sanction.fine_min,
            sanction.fine_max,
            sanction.currency,
            sanction.point_deduction_applicability,
            sanction.points_deducted,
            sanction.remedial_measures_json,
        )
        .run();

    for (const effect of effects) {
        await db
            .prepare(
                `INSERT INTO sanction_effects (id, sanction_id, effect_type, duration_min_months, duration_max_months, details)
                 VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .bind(
                effect.id,
                effect.sanction_id,
                effect.effect_type,
                effect.duration_min_months,
                effect.duration_max_months,
                effect.details,
            )
            .run();
    }
}

export async function findSanctionForRule(db: D1Database, ruleId: string): Promise<SanctionRow | null> {
    return db
        .prepare("SELECT * FROM sanctions WHERE violation_rule_id = ?")
        .bind(ruleId)
        .first<SanctionRow>();
}

export async function listEffectsForSanction(db: D1Database, sanctionId: string): Promise<SanctionEffectRow[]> {
    const res = await db
        .prepare("SELECT * FROM sanction_effects WHERE sanction_id = ?")
        .bind(sanctionId)
        .all<SanctionEffectRow>();

    return res.results;
}

export async function listChangeEventsForLineage(
    db: D1Database,
    workspaceId: string,
    lineageId: string,
): Promise<ChangeEventRow[]> {
    const res = await db
        .prepare("SELECT * FROM change_events WHERE workspace_id = ? AND lineage_id = ? ORDER BY effective_date ASC")
        .bind(workspaceId, lineageId)
        .all<ChangeEventRow>();

    return res.results;
}

export async function insertChangeEventRow(db: D1Database, row: ChangeEventRow): Promise<void> {
    await db
        .prepare(
            `INSERT OR IGNORE INTO change_events
             (id, workspace_id, lineage_id, from_rule_id, to_rule_id, change_type, effective_date, semantic_diff_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            row.id,
            row.workspace_id,
            row.lineage_id,
            row.from_rule_id,
            row.to_rule_id,
            row.change_type,
            row.effective_date,
            row.semantic_diff_json,
            row.created_at,
        )
        .run();
}

export async function deleteGraphRefsAndEdgesForDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<void> {
    await db
        .prepare("DELETE FROM local_provision_refs WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
    await db
        .prepare("DELETE FROM local_document_refs WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
    await db
        .prepare(
            "DELETE FROM document_relations WHERE workspace_id = ? AND (source_document_id = ? OR target_document_id = ?)",
        )
        .bind(workspaceId, documentId, documentId)
        .run();
    await db
        .prepare(
            "DELETE FROM provision_relations WHERE workspace_id = ? AND (source_document_id = ? OR target_document_id = ?)",
        )
        .bind(workspaceId, documentId, documentId)
        .run();
    await db
        .prepare(
            "DELETE FROM sanction_change_edges WHERE workspace_id = ? AND (source_document_id = ? OR target_document_id = ?)",
        )
        .bind(workspaceId, documentId, documentId)
        .run();
    await db
        .prepare("DELETE FROM violation_rules WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
}

export async function deleteLocalProvisionRef(
    db: D1Database,
    workspaceId: string,
    provisionId: string,
): Promise<void> {
    await db
        .prepare("DELETE FROM local_provision_refs WHERE workspace_id = ? AND provision_id = ?")
        .bind(workspaceId, provisionId)
        .run();
    await db
        .prepare(
            "DELETE FROM provision_relations WHERE workspace_id = ? AND (source_provision_id = ? OR target_provision_id = ?)",
        )
        .bind(workspaceId, provisionId, provisionId)
        .run();
}

export async function deleteAllGraphByWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    const tables = [
        "change_events",
        "violation_rules",
        "rule_lineages",
        "traffic_violations",
        "sanction_change_edges",
        "provision_relations",
        "document_relations",
        "local_provision_refs",
        "local_document_refs",
    ];

    for (const table of tables) {
        await db.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).bind(workspaceId).run();
    }
}
