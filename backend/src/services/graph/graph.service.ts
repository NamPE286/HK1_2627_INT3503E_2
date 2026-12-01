import type { D1Database } from "@cloudflare/workers-types";
import { buildSampleCorpusIds, deterministicId, PUBLIC_DEFAULT_WORKSPACE_ID } from "../../seed/sample-corpus";
import { createUuid } from "../../shared/crypto";
import { badRequest, inconsistentSanction, notFound, unknownReference } from "../../shared/problem";
import {
    deleteAllGraphByWorkspace,
    deleteDocumentRelationRow,
    deleteGraphRefsAndEdgesForDocument,
    deleteLocalProvisionRef,
    deleteProvisionRelationRow,
    deleteSanctionEdgeRow,
    deleteViolationRow,
    findLineageById,
    findLocalDocumentRef,
    findLocalProvisionRef,
    findSanctionForRule,
    findViolationById,
    insertChangeEventRow,
    insertRuleLineageRow,
    insertViolationRow,
    insertViolationRuleWithSanction,
    listChangeEventsForLineage,
    listDocumentRelationsInWorkspace,
    listEffectsForSanction,
    listLineagesForViolation,
    listLocalDocumentRefs,
    listProvisionRelationsInWorkspace,
    listRulesForLineage,
    listSanctionEdgesInWorkspace,
    listViolationsInWorkspace,
    updateViolationRow,
    upsertDocumentRelationRow,
    upsertLocalDocumentRef,
    upsertLocalProvisionRef,
    upsertProvisionRelationRow,
    upsertSanctionEdgeRow,
    type DocumentRelationRow,
    type ProvisionRelationRow,
    type RuleLineageRow,
    type SanctionChangeEdgeRow,
    type SanctionEffectRow,
    type SanctionRow,
    type TrafficViolationRow,
    type ViolationRuleRow,
} from "./graph.repository";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type SanctionEffectDto = {
    effect_type: "LICENSE_SUSPENSION" | "LICENSE_POINT_DEDUCTION" | "VEHICLE_CONFISCATION" | "OTHER";
    duration_min_months: number | null;
    duration_max_months: number | null;
    details: string | null;
};

export type SanctionDto = {
    fine_min: number;
    fine_max: number;
    currency: string;
    point_deduction_applicability: "APPLIES" | "NOT_APPLICABLE" | "UNKNOWN";
    points_deducted: number | null;
    additional_sanctions: SanctionEffectDto[];
    remedial_measures: string[];
};

export type SanctionSemanticDiffDto = {
    fine_min_before: number | null;
    fine_min_after: number | null;
    fine_max_before: number | null;
    fine_max_after: number | null;
    points_before: number | null;
    points_after: number | null;
    delta_percent: number | null;
    added_effects: SanctionEffectDto[];
    removed_effects: SanctionEffectDto[];
};

export type TrafficViolationDto = {
    id: string;
    workspace_id: string;
    canonical_name: string;
    action: string;
    target: string | null;
    location: string | null;
    core_conditions: string | null;
    aliases: string[];
};

export type ViolationRuleDto = {
    id: string;
    lineage_id: string;
    document_id: string;
    provision_id: string;
    effective_from: string;
    effective_to: string | null;
    status: "ACTIVE" | "SUPERSEDED" | "REPEALED" | "NOT_YET_EFFECTIVE";
    sanction: SanctionDto;
};

function parseJsonArray<T>(raw: string): T[] {
    try {
        const parsed = JSON.parse(raw) as unknown;

        return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
        return [];
    }
}

function toViolationDto(row: TrafficViolationRow): TrafficViolationDto {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        canonical_name: row.canonical_name,
        action: row.action,
        target: row.target,
        location: row.location,
        core_conditions: row.core_conditions,
        aliases: parseJsonArray<string>(row.aliases_json),
    };
}

function toDocumentRelationDto(row: DocumentRelationRow) {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        source_document_id: row.source_document_id,
        target_document_id: row.target_document_id,
        relation_type: row.relation_type,
        scope: row.scope,
        effective_date: row.effective_date,
        evidence_text: row.evidence_text,
        status: row.status,
    };
}

function toProvisionRelationDto(row: ProvisionRelationRow) {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        source_provision_id: row.source_provision_id,
        target_provision_id: row.target_provision_id ?? "",
        relation_type: row.relation_type,
        effective_date: row.effective_date,
        evidence_text: row.evidence_text,
        status: row.status,
    };
}

function toSanctionEdgeDto(row: SanctionChangeEdgeRow) {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        source_document_id: row.source_document_id,
        target_document_id: row.target_document_id,
        violation_id: row.violation_id,
        direction: row.direction,
        delta_percent: row.delta_percent,
        summary: row.summary,
    };
}

async function hydrateRuleDto(db: D1Database, rule: ViolationRuleRow, asOf?: string): Promise<ViolationRuleDto> {
    const sanction = await findSanctionForRule(db, rule.id);
    const effects = sanction ? await listEffectsForSanction(db, sanction.id) : [];

    let resolvedStatus = rule.status;

    if (asOf) {
        if (asOf < rule.effective_from) {
            resolvedStatus = "NOT_YET_EFFECTIVE";
        } else if (rule.effective_to && asOf > rule.effective_to) {
            resolvedStatus = "SUPERSEDED";
        } else {
            resolvedStatus = "ACTIVE";
        }
    }

    return {
        id: rule.id,
        lineage_id: rule.lineage_id,
        document_id: rule.document_id,
        provision_id: rule.provision_id,
        effective_from: rule.effective_from,
        effective_to: rule.effective_to,
        status: resolvedStatus,
        sanction: {
            fine_min: sanction?.fine_min ?? 0,
            fine_max: sanction?.fine_max ?? 0,
            currency: sanction?.currency ?? "VND",
            point_deduction_applicability: sanction?.point_deduction_applicability ?? "UNKNOWN",
            points_deducted: sanction?.points_deducted ?? null,
            additional_sanctions: effects.map((effect) => ({
                effect_type: effect.effect_type,
                duration_min_months: effect.duration_min_months,
                duration_max_months: effect.duration_max_months,
                details: effect.details,
            })),
            remedial_measures: sanction ? parseJsonArray<string>(sanction.remedial_measures_json) : [],
        },
    };
}

export async function syncDocumentReplica(
    db: D1Database,
    input: { documentId: string; workspaceId: string; documentNumber: string; status: string },
): Promise<void> {
    await upsertLocalDocumentRef(db, {
        document_id: input.documentId,
        workspace_id: input.workspaceId,
        document_number: input.documentNumber,
        status: input.status,
        updated_at: new Date().toISOString(),
    });
}

export async function syncProvisionReplica(
    db: D1Database,
    input: { provisionId: string; documentId: string; workspaceId: string; codeLabel: string },
): Promise<void> {
    await upsertLocalProvisionRef(db, {
        provision_id: input.provisionId,
        document_id: input.documentId,
        workspace_id: input.workspaceId,
        code_label: input.codeLabel,
        updated_at: new Date().toISOString(),
    });
}

export async function removeProvisionReplica(
    db: D1Database,
    workspaceId: string,
    provisionId: string,
): Promise<void> {
    await deleteLocalProvisionRef(db, workspaceId, provisionId);
}

export async function ensurePublicGraphSeed(db: D1Database): Promise<void> {
    const refs = await listLocalDocumentRefs(db, PUBLIC_DEFAULT_WORKSPACE_ID);

    if (refs.length > 0) {
        return;
    }

    await seedGraphSampleCorpus(db, PUBLIC_DEFAULT_WORKSPACE_ID);
}

export async function seedGraphSampleCorpus(db: D1Database, workspaceId: string): Promise<void> {
    const ids = await buildSampleCorpusIds(workspaceId);
    const now = new Date().toISOString();

    const docRefs = [
        { id: ids.docNd100, num: "100/2019/NĐ-CP", status: "REPLACED" },
        { id: ids.docNd123, num: "123/2021/NĐ-CP", status: "REPLACED" },
        { id: ids.docNd168, num: "168/2024/NĐ-CP", status: "ACTIVE" },
        { id: ids.docTt73, num: "73/2024/TT-BCA", status: "ACTIVE" },
        { id: ids.docDraft2026, num: "01/2026/NĐ-CP", status: "DRAFT" },
    ];

    for (const ref of docRefs) {
        await upsertLocalDocumentRef(db, {
            document_id: ref.id,
            workspace_id: workspaceId,
            document_number: ref.num,
            status: ref.status,
            updated_at: now,
        });
    }

    const provRefs = [
        { id: ids.provNd100Art5, docId: ids.docNd100, label: "Điều 5" },
        { id: ids.provNd100Art5Cl5, docId: ids.docNd100, label: "Khoản 5" },
        { id: ids.provNd123Art2, docId: ids.docNd123, label: "Điều 2" },
        { id: ids.provNd123Art2Cl34, docId: ids.docNd123, label: "Khoản 34" },
        { id: ids.provNd168Art6, docId: ids.docNd168, label: "Điều 6" },
        { id: ids.provNd168Art6Cl7, docId: ids.docNd168, label: "Khoản 7" },
        { id: ids.provNd168Art6Cl9, docId: ids.docNd168, label: "Khoản 9" },
        { id: ids.provNd168Art7, docId: ids.docNd168, label: "Điều 7" },
        { id: ids.provNd168Art7Cl7, docId: ids.docNd168, label: "Khoản 7" },
        { id: ids.provTt73Art4, docId: ids.docTt73, label: "Điều 4" },
        { id: ids.provDraftArt1, docId: ids.docDraft2026, label: "Điều 1" },
        { id: ids.provDraftArt1Cl1, docId: ids.docDraft2026, label: "Khoản 1" },
        { id: ids.provDraftArt2, docId: ids.docDraft2026, label: "Điều 2" },
    ];

    for (const ref of provRefs) {
        await upsertLocalProvisionRef(db, {
            provision_id: ref.id,
            document_id: ref.docId,
            workspace_id: workspaceId,
            code_label: ref.label,
            updated_at: now,
        });
    }

    const docRelations: DocumentRelationRow[] = [
        {
            id: await deterministicId(workspaceId, "rel-123-amends-100"),
            workspace_id: workspaceId,
            source_document_id: ids.docNd123,
            target_document_id: ids.docNd100,
            relation_type: "AMENDS",
            scope: "PARTIAL",
            effective_date: "2022-01-01",
            evidence_text: "Điều 2 Nghị định 123/2021/NĐ-CP sửa đổi, bổ sung một số điều của Nghị định 100/2019/NĐ-CP.",
            status: "ACCEPTED",
            created_at: now,
        },
        {
            id: await deterministicId(workspaceId, "rel-168-replaces-100"),
            workspace_id: workspaceId,
            source_document_id: ids.docNd168,
            target_document_id: ids.docNd100,
            relation_type: "FULLY_REPLACES",
            scope: "FULL",
            effective_date: "2025-01-01",
            evidence_text: "Nghị định 168/2024/NĐ-CP thay thế toàn bộ quy định xử phạt giao thông đường bộ tại Nghị định 100/2019/NĐ-CP.",
            status: "ACCEPTED",
            created_at: now,
        },
        {
            id: await deterministicId(workspaceId, "rel-tt73-guides-168"),
            workspace_id: workspaceId,
            source_document_id: ids.docTt73,
            target_document_id: ids.docNd168,
            relation_type: "GUIDES",
            scope: "PARTIAL",
            effective_date: "2025-01-01",
            evidence_text: "Thông tư 73/2024/TT-BCA hướng dẫn quy trình tuần tra, xử lý và trừ điểm GPLX theo Nghị định 168/2024/NĐ-CP.",
            status: "ACCEPTED",
            created_at: now,
        },
        {
            id: await deterministicId(workspaceId, "rel-draft-amends-168"),
            workspace_id: workspaceId,
            source_document_id: ids.docDraft2026,
            target_document_id: ids.docNd168,
            relation_type: "AMENDS",
            scope: "PARTIAL",
            effective_date: "2026-07-01",
            evidence_text: "Điều 1 Dự thảo 01/2026/NĐ-CP sửa đổi Khoản 7 Điều 6 Nghị định 168/2024/NĐ-CP.",
            status: "ACCEPTED",
            created_at: now,
        },
    ];

    for (const rel of docRelations) {
        await upsertDocumentRelationRow(db, rel);
    }

    await upsertProvisionRelationRow(db, {
        id: await deterministicId(workspaceId, "prel-draft-a1c1-nd168-a6c7"),
        workspace_id: workspaceId,
        source_document_id: ids.docDraft2026,
        source_provision_id: ids.provDraftArt1Cl1,
        target_document_id: ids.docNd168,
        target_provision_id: ids.provNd168Art6Cl7,
        relation_type: "AMENDS",
        effective_date: "2026-07-01",
        evidence_text: "Sửa đổi khoản 7 Điều 6 Nghị định số 168/2024/NĐ-CP về dừng, đỗ xe trên cao tốc.",
        status: "ACCEPTED",
        created_at: now,
    });

    const existingViolation = await findViolationById(db, workspaceId, ids.violationRedLight);

    if (!existingViolation) {
        await insertViolationRow(db, {
            id: ids.violationRedLight,
            workspace_id: workspaceId,
            canonical_name: "Không chấp hành hiệu lệnh của đèn tín hiệu giao thông",
            action: "Không chấp hành hiệu lệnh đèn tín hiệu",
            target: "Đèn tín hiệu giao thông",
            location: "Nơi giao nhau có đèn tín hiệu",
            core_conditions: "Điều khiển phương tiện tham gia giao thông đường bộ",
            aliases_json: JSON.stringify(["vượt đèn đỏ", "vượt đèn vàng", "không tuân thủ đèn giao thông"]),
            created_at: now,
        });

        await insertRuleLineageRow(db, {
            id: ids.lineageCar,
            workspace_id: workspaceId,
            violation_id: ids.violationRedLight,
            subject_context: "Người điều khiển xe ô tô",
            vehicle_type: "CAR",
            created_at: now,
        });

        await insertRuleLineageRow(db, {
            id: ids.lineageBike,
            workspace_id: workspaceId,
            violation_id: ids.violationRedLight,
            subject_context: "Người điều khiển xe mô tô, xe gắn máy",
            vehicle_type: "MOTORBIKE",
            created_at: now,
        });

        await insertViolationRuleWithSanction(
            db,
            {
                id: ids.ruleCar2019,
                workspace_id: workspaceId,
                lineage_id: ids.lineageCar,
                document_id: ids.docNd100,
                provision_id: ids.provNd100Art5Cl5,
                effective_from: "2020-01-01",
                effective_to: "2021-12-31",
                status: "SUPERSEDED",
                created_at: now,
            },
            {
                id: await deterministicId(workspaceId, "sanc-car-2019"),
                violation_rule_id: ids.ruleCar2019,
                fine_min: 3_000_000,
                fine_max: 5_000_000,
                currency: "VND",
                point_deduction_applicability: "NOT_APPLICABLE",
                points_deducted: null,
                remedial_measures_json: "[]",
            },
            [
                {
                    id: await deterministicId(workspaceId, "eff-car-2019"),
                    sanction_id: await deterministicId(workspaceId, "sanc-car-2019"),
                    effect_type: "LICENSE_SUSPENSION",
                    duration_min_months: 1,
                    duration_max_months: 3,
                    details: "Tước quyền sử dụng GPLX từ 01 đến 03 tháng",
                },
            ],
        );

        await insertViolationRuleWithSanction(
            db,
            {
                id: ids.ruleCar2021,
                workspace_id: workspaceId,
                lineage_id: ids.lineageCar,
                document_id: ids.docNd123,
                provision_id: ids.provNd123Art2Cl34,
                effective_from: "2022-01-01",
                effective_to: "2024-12-31",
                status: "SUPERSEDED",
                created_at: now,
            },
            {
                id: await deterministicId(workspaceId, "sanc-car-2021"),
                violation_rule_id: ids.ruleCar2021,
                fine_min: 4_000_000,
                fine_max: 6_000_000,
                currency: "VND",
                point_deduction_applicability: "NOT_APPLICABLE",
                points_deducted: null,
                remedial_measures_json: "[]",
            },
            [
                {
                    id: await deterministicId(workspaceId, "eff-car-2021"),
                    sanction_id: await deterministicId(workspaceId, "sanc-car-2021"),
                    effect_type: "LICENSE_SUSPENSION",
                    duration_min_months: 1,
                    duration_max_months: 3,
                    details: "Tước quyền sử dụng GPLX từ 01 đến 03 tháng",
                },
            ],
        );

        await insertViolationRuleWithSanction(
            db,
            {
                id: ids.ruleCar2025,
                workspace_id: workspaceId,
                lineage_id: ids.lineageCar,
                document_id: ids.docNd168,
                provision_id: ids.provNd168Art6Cl9,
                effective_from: "2025-01-01",
                effective_to: null,
                status: "ACTIVE",
                created_at: now,
            },
            {
                id: await deterministicId(workspaceId, "sanc-car-2025"),
                violation_rule_id: ids.ruleCar2025,
                fine_min: 18_000_000,
                fine_max: 20_000_000,
                currency: "VND",
                point_deduction_applicability: "APPLIES",
                points_deducted: 4,
                remedial_measures_json: "[]",
            },
            [
                {
                    id: await deterministicId(workspaceId, "eff-car-2025"),
                    sanction_id: await deterministicId(workspaceId, "sanc-car-2025"),
                    effect_type: "LICENSE_POINT_DEDUCTION",
                    duration_min_months: null,
                    duration_max_months: null,
                    details: "Trừ 04 điểm giấy phép lái xe",
                },
            ],
        );

        await insertViolationRuleWithSanction(
            db,
            {
                id: ids.ruleBike2025,
                workspace_id: workspaceId,
                lineage_id: ids.lineageBike,
                document_id: ids.docNd168,
                provision_id: ids.provNd168Art7Cl7,
                effective_from: "2025-01-01",
                effective_to: null,
                status: "ACTIVE",
                created_at: now,
            },
            {
                id: await deterministicId(workspaceId, "sanc-bike-2025"),
                violation_rule_id: ids.ruleBike2025,
                fine_min: 4_000_000,
                fine_max: 6_000_000,
                currency: "VND",
                point_deduction_applicability: "APPLIES",
                points_deducted: 4,
                remedial_measures_json: "[]",
            },
            [
                {
                    id: await deterministicId(workspaceId, "eff-bike-2025"),
                    sanction_id: await deterministicId(workspaceId, "sanc-bike-2025"),
                    effect_type: "LICENSE_POINT_DEDUCTION",
                    duration_min_months: null,
                    duration_max_months: null,
                    details: "Trừ 04 điểm giấy phép lái xe",
                },
            ],
        );

        const diff2021: SanctionSemanticDiffDto = {
            fine_min_before: 3_000_000,
            fine_min_after: 4_000_000,
            fine_max_before: 5_000_000,
            fine_max_after: 6_000_000,
            points_before: null,
            points_after: null,
            delta_percent: 25,
            added_effects: [],
            removed_effects: [],
        };

        const diff2025: SanctionSemanticDiffDto = {
            fine_min_before: 4_000_000,
            fine_min_after: 18_000_000,
            fine_max_before: 6_000_000,
            fine_max_after: 20_000_000,
            points_before: null,
            points_after: 4,
            delta_percent: 280,
            added_effects: [
                {
                    effect_type: "LICENSE_POINT_DEDUCTION",
                    duration_min_months: null,
                    duration_max_months: null,
                    details: "Trừ 04 điểm giấy phép lái xe",
                },
            ],
            removed_effects: [
                {
                    effect_type: "LICENSE_SUSPENSION",
                    duration_min_months: 1,
                    duration_max_months: 3,
                    details: "Tước quyền sử dụng GPLX từ 01 đến 03 tháng",
                },
            ],
        };

        await insertChangeEventRow(db, {
            id: await deterministicId(workspaceId, "cev-car-2021"),
            workspace_id: workspaceId,
            lineage_id: ids.lineageCar,
            from_rule_id: ids.ruleCar2019,
            to_rule_id: ids.ruleCar2021,
            change_type: "AMENDED",
            effective_date: "2022-01-01",
            semantic_diff_json: JSON.stringify(diff2021),
            created_at: now,
        });

        await insertChangeEventRow(db, {
            id: await deterministicId(workspaceId, "cev-car-2025"),
            workspace_id: workspaceId,
            lineage_id: ids.lineageCar,
            from_rule_id: ids.ruleCar2021,
            to_rule_id: ids.ruleCar2025,
            change_type: "REPLACED",
            effective_date: "2025-01-01",
            semantic_diff_json: JSON.stringify(diff2025),
            created_at: now,
        });

        await upsertSanctionEdgeRow(db, {
            id: await deterministicId(workspaceId, "sedge-draft-highway-stop"),
            workspace_id: workspaceId,
            source_document_id: ids.docDraft2026,
            target_document_id: ids.docNd168,
            violation_id: ids.violationRedLight,
            direction: "INCREASED",
            delta_percent: 30.8,
            summary: "Tăng khung phạt dừng, đỗ xe trên cao tốc từ 12–14 triệu lên 16–18 triệu đồng và trừ 08 điểm GPLX.",
            old_fine_min: 12_000_000,
            old_fine_max: 14_000_000,
            new_fine_min: 16_000_000,
            new_fine_max: 18_000_000,
            created_at: now,
        });
    }
}

export async function getDualModeGraph(
    db: D1Database,
    workspaceId: string,
    mode: "sanction_change" | "document_influence" | "all",
) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const [docRefs, docRelations, provRelations, sanctionEdges, violations] = await Promise.all([
        listLocalDocumentRefs(db, workspaceId),
        listDocumentRelationsInWorkspace(db, workspaceId),
        listProvisionRelationsInWorkspace(db, workspaceId),
        listSanctionEdgesInWorkspace(db, workspaceId),
        listViolationsInWorkspace(db, workspaceId),
    ]);

    const nodes = [
        ...docRefs.map((ref) => ({
            id: ref.document_id,
            node_type: "DOCUMENT" as const,
            label: ref.document_number,
            status: ref.status,
        })),
        ...violations.map((v) => ({
            id: v.id,
            node_type: "VIOLATION" as const,
            label: v.canonical_name,
            status: null,
        })),
    ];

    return {
        mode,
        nodes,
        document_relations: mode === "sanction_change" ? [] : docRelations.map(toDocumentRelationDto),
        provision_relations: mode === "sanction_change" ? [] : provRelations.map(toProvisionRelationDto),
        sanction_edges: mode === "document_influence" ? [] : sanctionEdges.map(toSanctionEdgeDto),
    };
}

export async function getDocumentRelationsView(db: D1Database, workspaceId: string, documentId: string) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const ref = await findLocalDocumentRef(db, workspaceId, documentId);

    if (!ref) {
        throw notFound(`Document '${documentId}' not found in graph replica.`);
    }

    const all = await listDocumentRelationsInWorkspace(db, workspaceId);

    return {
        document_id: documentId,
        accepted_outgoing: all
            .filter((r) => r.source_document_id === documentId && r.status === "ACCEPTED")
            .map(toDocumentRelationDto),
        accepted_incoming: all
            .filter((r) => r.target_document_id === documentId && r.status === "ACCEPTED")
            .map(toDocumentRelationDto),
        candidates: all
            .filter(
                (r) =>
                    (r.source_document_id === documentId || r.target_document_id === documentId) &&
                    r.status !== "ACCEPTED",
            )
            .map(toDocumentRelationDto),
    };
}

export async function upsertDocumentRelation(
    db: D1Database,
    workspaceId: string,
    relationId: string,
    input: {
        source_document_id: string;
        target_document_id: string;
        relation_type: string;
        scope?: "FULL" | "PARTIAL" | "UNKNOWN";
        effective_date?: string | null;
        evidence_text?: string | null;
        status?: "ACCEPTED" | "CANDIDATE" | "CONFLICT";
    },
) {
    const [srcRef, tgtRef] = await Promise.all([
        findLocalDocumentRef(db, workspaceId, input.source_document_id),
        findLocalDocumentRef(db, workspaceId, input.target_document_id),
    ]);

    if (!srcRef) {
        throw unknownReference(
            `Unknown source_document_id '${input.source_document_id}' in local graph reference replica.`,
        );
    }

    if (!tgtRef) {
        throw unknownReference(
            `Unknown target_document_id '${input.target_document_id}' in local graph reference replica.`,
        );
    }

    const row: DocumentRelationRow = {
        id: relationId,
        workspace_id: workspaceId,
        source_document_id: input.source_document_id,
        target_document_id: input.target_document_id,
        relation_type: input.relation_type,
        scope: input.scope ?? "PARTIAL",
        effective_date: input.effective_date ?? null,
        evidence_text: input.evidence_text ?? null,
        status: input.status ?? "ACCEPTED",
        created_at: new Date().toISOString(),
    };

    const created = await upsertDocumentRelationRow(db, row);

    return { created, relation: toDocumentRelationDto(row) };
}

export async function deleteDocumentRelation(
    db: D1Database,
    workspaceId: string,
    relationId: string,
): Promise<void> {
    const deleted = await deleteDocumentRelationRow(db, workspaceId, relationId);

    if (!deleted) {
        throw notFound(`Document relation '${relationId}' not found.`);
    }
}

export async function getProvisionRelationsView(db: D1Database, workspaceId: string, provisionId: string) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const ref = await findLocalProvisionRef(db, workspaceId, provisionId);

    if (!ref) {
        throw notFound(`Provision '${provisionId}' not found in graph replica.`);
    }

    const all = await listProvisionRelationsInWorkspace(db, workspaceId);

    return {
        provision_id: provisionId,
        outgoing: all.filter((r) => r.source_provision_id === provisionId).map(toProvisionRelationDto),
        incoming: all.filter((r) => r.target_provision_id === provisionId).map(toProvisionRelationDto),
    };
}

export async function upsertProvisionRelation(
    db: D1Database,
    workspaceId: string,
    relationId: string,
    input: {
        source_provision_id: string;
        target_provision_id: string;
        relation_type: string;
        effective_date?: string | null;
        evidence_text?: string | null;
        status?: "ACCEPTED" | "CANDIDATE" | "CONFLICT";
    },
) {
    const [srcRef, tgtRef] = await Promise.all([
        findLocalProvisionRef(db, workspaceId, input.source_provision_id),
        findLocalProvisionRef(db, workspaceId, input.target_provision_id),
    ]);

    if (!srcRef) {
        throw unknownReference(
            `Unknown source_provision_id '${input.source_provision_id}' in local graph reference replica.`,
        );
    }

    if (!tgtRef) {
        throw unknownReference(
            `Unknown target_provision_id '${input.target_provision_id}' in local graph reference replica.`,
        );
    }

    const row: ProvisionRelationRow = {
        id: relationId,
        workspace_id: workspaceId,
        source_document_id: srcRef.document_id,
        source_provision_id: input.source_provision_id,
        target_document_id: tgtRef.document_id,
        target_provision_id: input.target_provision_id,
        relation_type: input.relation_type,
        effective_date: input.effective_date ?? null,
        evidence_text: input.evidence_text ?? null,
        status: input.status ?? "ACCEPTED",
        created_at: new Date().toISOString(),
    };

    const created = await upsertProvisionRelationRow(db, row);

    return { created, relation: toProvisionRelationDto(row) };
}

export async function deleteProvisionRelation(
    db: D1Database,
    workspaceId: string,
    relationId: string,
): Promise<void> {
    const deleted = await deleteProvisionRelationRow(db, workspaceId, relationId);

    if (!deleted) {
        throw notFound(`Provision relation '${relationId}' not found.`);
    }
}

export async function upsertSanctionEdge(
    db: D1Database,
    workspaceId: string,
    edgeId: string,
    input: {
        source_document_id: string;
        target_document_id: string;
        violation_id: string;
        direction: "INCREASED" | "DECREASED" | "ADDED" | "REPEALED" | "UNCHANGED";
        delta_percent?: number | null;
        summary: string;
    },
) {
    const [srcRef, tgtRef, violation] = await Promise.all([
        findLocalDocumentRef(db, workspaceId, input.source_document_id),
        findLocalDocumentRef(db, workspaceId, input.target_document_id),
        findViolationById(db, workspaceId, input.violation_id),
    ]);

    if (!srcRef || !tgtRef) {
        throw unknownReference("Source or target document does not exist in local graph reference replica.");
    }

    if (!violation) {
        throw unknownReference(`Unknown violation_id '${input.violation_id}' in workspace.`);
    }

    const row: SanctionChangeEdgeRow = {
        id: edgeId,
        workspace_id: workspaceId,
        source_document_id: input.source_document_id,
        target_document_id: input.target_document_id,
        violation_id: input.violation_id,
        direction: input.direction,
        delta_percent: input.delta_percent ?? null,
        summary: input.summary,
        old_fine_min: null,
        old_fine_max: null,
        new_fine_min: null,
        new_fine_max: null,
        created_at: new Date().toISOString(),
    };

    const created = await upsertSanctionEdgeRow(db, row);

    return { created, edge: toSanctionEdgeDto(row) };
}

export async function deleteSanctionEdge(db: D1Database, workspaceId: string, edgeId: string): Promise<void> {
    const deleted = await deleteSanctionEdgeRow(db, workspaceId, edgeId);

    if (!deleted) {
        throw notFound(`Sanction change edge '${edgeId}' not found.`);
    }
}

export async function queryViolations(
    db: D1Database,
    workspaceId: string,
    q?: string,
): Promise<TrafficViolationDto[]> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const rows = await listViolationsInWorkspace(db, workspaceId);
    const search = q?.trim().toLowerCase();

    return rows
        .map(toViolationDto)
        .filter((item) => {
            if (!search) {
                return true;
            }

            const haystack = [
                item.canonical_name,
                item.action,
                item.target ?? "",
                item.location ?? "",
                ...item.aliases,
            ]
                .join(" ")
                .toLowerCase();

            return haystack.includes(search);
        });
}

export async function createViolation(
    db: D1Database,
    workspaceId: string,
    input: {
        canonical_name: string;
        action: string;
        target?: string | null;
        location?: string | null;
        core_conditions?: string | null;
        source_document_id?: string | null;
        aliases?: string[];
    },
): Promise<TrafficViolationDto> {
    if (input.source_document_id) {
        const ref = await findLocalDocumentRef(db, workspaceId, input.source_document_id);

        if (!ref) {
            throw unknownReference(
                `Unknown source_document_id '${input.source_document_id}' in local graph reference replica.`,
            );
        }
    }

    const row: TrafficViolationRow = {
        id: createUuid(),
        workspace_id: workspaceId,
        canonical_name: input.canonical_name.trim(),
        action: input.action.trim(),
        target: input.target?.trim() || null,
        location: input.location?.trim() || null,
        core_conditions: input.core_conditions?.trim() || null,
        aliases_json: JSON.stringify(input.aliases ?? []),
        created_at: new Date().toISOString(),
    };

    await insertViolationRow(db, row);

    return toViolationDto(row);
}

export async function getViolationDetail(db: D1Database, workspaceId: string, violationId: string) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const violation = await findViolationById(db, workspaceId, violationId);

    if (!violation) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }

    const lineages = await listLineagesForViolation(db, workspaceId, violationId);

    return {
        violation: toViolationDto(violation),
        lineages: lineages.map((l) => ({
            id: l.id,
            violation_id: l.violation_id,
            subject_context: l.subject_context,
            vehicle_type: l.vehicle_type,
        })),
    };
}

export async function updateViolation(
    db: D1Database,
    workspaceId: string,
    violationId: string,
    input: {
        canonical_name?: string;
        action?: string;
        target?: string | null;
        location?: string | null;
        core_conditions?: string | null;
        aliases?: string[];
    },
): Promise<TrafficViolationDto> {
    const existing = await findViolationById(db, workspaceId, violationId);

    if (!existing) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }

    const nextRow: TrafficViolationRow = {
        ...existing,
        canonical_name: input.canonical_name?.trim() || existing.canonical_name,
        action: input.action?.trim() || existing.action,
        target: input.target !== undefined ? input.target : existing.target,
        location: input.location !== undefined ? input.location : existing.location,
        core_conditions: input.core_conditions !== undefined ? input.core_conditions : existing.core_conditions,
        aliases_json: input.aliases !== undefined ? JSON.stringify(input.aliases) : existing.aliases_json,
    };

    await updateViolationRow(db, nextRow);

    return toViolationDto(nextRow);
}

export async function deleteViolation(db: D1Database, workspaceId: string, violationId: string): Promise<void> {
    const deleted = await deleteViolationRow(db, workspaceId, violationId);

    if (!deleted) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }
}

export async function getViolationRulesAsOf(
    db: D1Database,
    workspaceId: string,
    violationId: string,
    asOfRaw?: string,
) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const asOf = asOfRaw?.trim() || new Date().toISOString().slice(0, 10);

    if (!ISO_DATE_RE.test(asOf) || Number.isNaN(Date.parse(asOf))) {
        throw badRequest("as_of must be a valid ISO date in YYYY-MM-DD format.", [
            { field: "as_of", message: "Expected YYYY-MM-DD" },
        ]);
    }

    const violation = await findViolationById(db, workspaceId, violationId);

    if (!violation) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }

    const lineages = await listLineagesForViolation(db, workspaceId, violationId);
    const results = [];

    for (const lineage of lineages) {
        const rules = await listRulesForLineage(db, workspaceId, lineage.id);
        const matching = rules.find(
            (rule) => rule.effective_from <= asOf && (rule.effective_to === null || asOf <= rule.effective_to),
        );

        results.push({
            lineage: {
                id: lineage.id,
                violation_id: lineage.violation_id,
                subject_context: lineage.subject_context,
                vehicle_type: lineage.vehicle_type,
            },
            applicable_rule: matching ? await hydrateRuleDto(db, matching, asOf) : null,
        });
    }

    return {
        violation_id: violation.id,
        canonical_name: violation.canonical_name,
        as_of: asOf,
        lineages: results,
    };
}

export async function createViolationRule(
    db: D1Database,
    workspaceId: string,
    violationId: string,
    input: {
        lineage_id: string;
        document_id: string;
        provision_id: string;
        effective_from: string;
        effective_to?: string | null;
        sanction: SanctionDto;
    },
): Promise<ViolationRuleDto> {
    const violation = await findViolationById(db, workspaceId, violationId);

    if (!violation) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }

    const lineage = await findLineageById(db, workspaceId, input.lineage_id);

    if (!lineage || lineage.violation_id !== violationId) {
        throw notFound(`RuleLineage '${input.lineage_id}' not found for this violation.`);
    }

    const [docRef, provRef] = await Promise.all([
        findLocalDocumentRef(db, workspaceId, input.document_id),
        findLocalProvisionRef(db, workspaceId, input.provision_id),
    ]);

    if (!docRef || !provRef) {
        throw unknownReference("document_id or provision_id does not exist in local graph reference replica.");
    }

    if (input.effective_to && input.effective_from > input.effective_to) {
        throw inconsistentSanction("effective_from must be less than or equal to effective_to.", [
            { field: "effective_to", message: "Must be >= effective_from" },
        ]);
    }

    if (input.sanction.fine_min > input.sanction.fine_max) {
        throw inconsistentSanction("fine_min must be less than or equal to fine_max.", [
            { field: "sanction.fine_min", message: "Must be <= fine_max" },
        ]);
    }

    if (
        input.sanction.point_deduction_applicability === "NOT_APPLICABLE" &&
        input.sanction.points_deducted !== null
    ) {
        throw inconsistentSanction(
            "points_deducted must be null when point_deduction_applicability is NOT_APPLICABLE.",
            [{ field: "sanction.points_deducted", message: "Must be null" }],
        );
    }

    if (
        input.sanction.point_deduction_applicability === "APPLIES" &&
        (input.sanction.points_deducted === null ||
            input.sanction.points_deducted < 1 ||
            input.sanction.points_deducted > 12)
    ) {
        throw inconsistentSanction(
            "points_deducted must be between 1 and 12 when point_deduction_applicability is APPLIES.",
            [{ field: "sanction.points_deducted", message: "Expected integer 1-12" }],
        );
    }

    const ruleId = createUuid();
    const sanctionId = createUuid();
    const now = new Date().toISOString();

    const ruleRow: ViolationRuleRow = {
        id: ruleId,
        workspace_id: workspaceId,
        lineage_id: input.lineage_id,
        document_id: input.document_id,
        provision_id: input.provision_id,
        effective_from: input.effective_from,
        effective_to: input.effective_to ?? null,
        status: "ACTIVE",
        created_at: now,
    };

    const sanctionRow: SanctionRow = {
        id: sanctionId,
        violation_rule_id: ruleId,
        fine_min: input.sanction.fine_min,
        fine_max: input.sanction.fine_max,
        currency: input.sanction.currency || "VND",
        point_deduction_applicability: input.sanction.point_deduction_applicability,
        points_deducted: input.sanction.points_deducted,
        remedial_measures_json: JSON.stringify(input.sanction.remedial_measures ?? []),
    };

    const effectRows: SanctionEffectRow[] = (input.sanction.additional_sanctions ?? []).map((effect) => ({
        id: createUuid(),
        sanction_id: sanctionId,
        effect_type: effect.effect_type,
        duration_min_months: effect.duration_min_months,
        duration_max_months: effect.duration_max_months,
        details: effect.details,
    }));

    await insertViolationRuleWithSanction(db, ruleRow, sanctionRow, effectRows);

    return hydrateRuleDto(db, ruleRow);
}

export async function getViolationHistory(db: D1Database, workspaceId: string, violationId: string) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const violation = await findViolationById(db, workspaceId, violationId);

    if (!violation) {
        throw notFound(`Traffic violation '${violationId}' not found.`);
    }

    const lineages = await listLineagesForViolation(db, workspaceId, violationId);
    const timelines = [];

    for (const lineage of lineages) {
        const [rules, events] = await Promise.all([
            listRulesForLineage(db, workspaceId, lineage.id),
            listChangeEventsForLineage(db, workspaceId, lineage.id),
        ]);

        const hydratedRules = await Promise.all(rules.map((r) => hydrateRuleDto(db, r)));

        timelines.push({
            lineage: {
                id: lineage.id,
                violation_id: lineage.violation_id,
                subject_context: lineage.subject_context,
                vehicle_type: lineage.vehicle_type,
            },
            rules: hydratedRules,
            change_events: events.map((ev) => ({
                id: ev.id,
                from_rule_id: ev.from_rule_id,
                to_rule_id: ev.to_rule_id,
                change_type: ev.change_type,
                effective_date: ev.effective_date,
                semantic_diff: JSON.parse(ev.semantic_diff_json) as SanctionSemanticDiffDto,
            })),
        });
    }

    return {
        violation_id: violation.id,
        canonical_name: violation.canonical_name,
        timelines,
    };
}

export async function exportWorkspaceGraphSnapshot(db: D1Database, workspaceId: string) {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicGraphSeed(db);
    }

    const [documentRelations, provisionRelations, sanctionEdges] = await Promise.all([
        listDocumentRelationsInWorkspace(db, workspaceId),
        listProvisionRelationsInWorkspace(db, workspaceId),
        listSanctionEdgesInWorkspace(db, workspaceId),
    ]);

    return { documentRelations, provisionRelations, sanctionEdges };
}

export async function deleteRelationsForDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<void> {
    await deleteGraphRefsAndEdgesForDocument(db, workspaceId, documentId);
}

export async function deleteGraphDataForWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await deleteAllGraphByWorkspace(db, workspaceId);
}
