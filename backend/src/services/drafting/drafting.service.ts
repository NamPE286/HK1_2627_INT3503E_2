import type { D1Database } from "@cloudflare/workers-types";
import { buildSampleCorpusIds, PUBLIC_DEFAULT_WORKSPACE_ID } from "../../seed/sample-corpus";
import { createUuid } from "../../shared/crypto";
import { badRequest, notFound } from "../../shared/problem";
import {
    bumpDocumentEtag,
    deleteAllDraftingByWorkspace,
    deleteDocumentRecord,
    deleteProvisionRecord,
    findDocumentById,
    findProvisionById,
    insertDocument,
    insertDraftRevision,
    insertProvision,
    listAllProvisionsInWorkspace,
    listDocumentsInWorkspace,
    listProvisionsForDocument,
    listRevisionsForDocument,
    updateDocumentRecord,
    updateProvisionRecord,
    type DocumentStatus,
    type DocumentType,
    type DraftRevisionRow,
    type LegalDocumentRow,
    type ProvisionLevel,
    type ProvisionRow,
} from "./drafting.repository";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DocumentV1Dto = {
    id: string;
    workspace_id: string;
    document_number: string;
    title: string;
    document_type: DocumentType;
    agency: string | null;
    issued_at: string | null;
    effective_from: string | null;
    effective_to: string | null;
    status: DocumentStatus;
    etag_version: number;
};

export type ProvisionDto = {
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
};

export type ProvisionTreeNodeDto = {
    id: string;
    level: ProvisionLevel;
    code_label: string;
    ordinal_index: number;
    heading: string | null;
    body_text: string;
    sort_order: number;
    children: ProvisionTreeNodeDto[];
};

export type DocumentDetailV1Dto = DocumentV1Dto & {
    provisions: ProvisionDto[];
};

export type DocumentDetailV2Dto = {
    id: string;
    workspace_id: string;
    document_number: string;
    title: string;
    document_type: DocumentType;
    agency: string | null;
    lifecycle: {
        issued_at: string | null;
        effective_from: string | null;
        effective_to: string | null;
        status: DocumentStatus;
        is_effective_now: boolean;
    };
    stats: {
        total_articles: number;
        total_clauses: number;
        total_points: number;
    };
    provision_tree: ProvisionTreeNodeDto[];
};

function normalizeDocumentNumber(raw: string): string {
    return raw.trim().toUpperCase().replace(/\s+/g, "");
}

function validateOptionalDate(value: string | null | undefined, fieldName: string): string | null {
    if (value === undefined || value === null || value === "") {
        return null;
    }

    if (!ISO_DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
        throw badRequest(`${fieldName} must be in YYYY-MM-DD format.`, [
            { field: fieldName, message: "Expected ISO date YYYY-MM-DD" },
        ]);
    }

    return value;
}

export function toDocumentV1Dto(row: LegalDocumentRow): DocumentV1Dto {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        document_number: row.document_number,
        title: row.title,
        document_type: row.document_type,
        agency: row.agency,
        issued_at: row.issued_at,
        effective_from: row.effective_from,
        effective_to: row.effective_to,
        status: row.status,
        etag_version: row.etag_version,
    };
}

export function toProvisionDto(row: ProvisionRow): ProvisionDto {
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        document_id: row.document_id,
        parent_id: row.parent_id,
        level: row.level,
        code_label: row.code_label,
        ordinal_index: row.ordinal_index,
        heading: row.heading,
        body_text: row.body_text,
        sort_order: row.sort_order,
    };
}

export function buildProvisionTree(provisions: readonly ProvisionRow[]): ProvisionTreeNodeDto[] {
    const nodeMap = new Map<string, ProvisionTreeNodeDto>();
    const roots: ProvisionTreeNodeDto[] = [];

    for (const row of provisions) {
        nodeMap.set(row.id, {
            id: row.id,
            level: row.level,
            code_label: row.code_label,
            ordinal_index: row.ordinal_index,
            heading: row.heading,
            body_text: row.body_text,
            sort_order: row.sort_order,
            children: [],
        });
    }

    for (const row of provisions) {
        const node = nodeMap.get(row.id)!;

        if (row.parent_id && nodeMap.has(row.parent_id)) {
            nodeMap.get(row.parent_id)!.children.push(node);
        } else {
            roots.push(node);
        }
    }

    return roots;
}

function isEffectiveToday(doc: LegalDocumentRow): boolean {
    if (doc.status === "DRAFT" || doc.status === "REPLACED" || doc.status === "REPEALED") {
        return false;
    }

    const today = new Date().toISOString().slice(0, 10);

    if (doc.effective_from && doc.effective_from > today) {
        return false;
    }

    if (doc.effective_to && doc.effective_to < today) {
        return false;
    }

    return true;
}

export async function ensurePublicDraftingSeed(db: D1Database): Promise<void> {
    const existing = await listDocumentsInWorkspace(db, PUBLIC_DEFAULT_WORKSPACE_ID);

    if (existing.length > 0) {
        return;
    }

    await seedDraftingSampleCorpus(db, PUBLIC_DEFAULT_WORKSPACE_ID);
}

export async function seedDraftingSampleCorpus(db: D1Database, workspaceId: string): Promise<void> {
    const ids = await buildSampleCorpusIds(workspaceId);
    const now = new Date().toISOString();

    const docs: LegalDocumentRow[] = [
        {
            id: ids.docNd100,
            workspace_id: workspaceId,
            document_number: "100/2019/NĐ-CP",
            normalized_number: "100/2019/NĐ-CP",
            title: "Nghị định quy định xử phạt vi phạm hành chính trong lĩnh vực giao thông đường bộ và đường sắt",
            document_type: "DECREE",
            agency: "Chính phủ",
            issued_at: "2019-12-30",
            effective_from: "2020-01-01",
            effective_to: "2024-12-31",
            status: "REPLACED",
            etag_version: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.docNd123,
            workspace_id: workspaceId,
            document_number: "123/2021/NĐ-CP",
            normalized_number: "123/2021/NĐ-CP",
            title: "Nghị định sửa đổi, bổ sung một số điều của các Nghị định quy định xử phạt vi phạm hành chính trong lĩnh vực hàng hải; giao thông đường bộ, đường sắt",
            document_type: "DECREE",
            agency: "Chính phủ",
            issued_at: "2021-12-28",
            effective_from: "2022-01-01",
            effective_to: "2024-12-31",
            status: "REPLACED",
            etag_version: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.docNd168,
            workspace_id: workspaceId,
            document_number: "168/2024/NĐ-CP",
            normalized_number: "168/2024/NĐ-CP",
            title: "Nghị định quy định xử phạt vi phạm hành chính về trật tự, an toàn giao thông trong lĩnh vực giao thông đường bộ; trừ điểm, phục hồi điểm giấy phép lái xe",
            document_type: "DECREE",
            agency: "Chính phủ",
            issued_at: "2024-12-26",
            effective_from: "2025-01-01",
            effective_to: null,
            status: "ACTIVE",
            etag_version: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.docTt73,
            workspace_id: workspaceId,
            document_number: "73/2024/TT-BCA",
            normalized_number: "73/2024/TT-BCA",
            title: "Thông tư quy định công tác tuần tra, kiểm soát, xử lý vi phạm pháp luật về trật tự, an toàn giao thông đường bộ của Cảnh sát giao thông",
            document_type: "CIRCULAR",
            agency: "Bộ Công an",
            issued_at: "2024-11-15",
            effective_from: "2025-01-01",
            effective_to: null,
            status: "ACTIVE",
            etag_version: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.docDraft2026,
            workspace_id: workspaceId,
            document_number: "01/2026/NĐ-CP",
            normalized_number: "01/2026/NĐ-CP",
            title: "Dự thảo Nghị định sửa đổi, bổ sung một số điều của Nghị định số 168/2024/NĐ-CP",
            document_type: "DRAFT",
            agency: "Chính phủ",
            issued_at: "2026-03-01",
            effective_from: "2026-07-01",
            effective_to: null,
            status: "DRAFT",
            etag_version: 1,
            created_at: now,
            updated_at: null,
        },
    ];

    for (const doc of docs) {
        const exists = await findDocumentById(db, workspaceId, doc.id);

        if (!exists) {
            await insertDocument(db, doc);
        }
    }

    const provisions: ProvisionRow[] = [
        {
            id: ids.provNd100Art5,
            workspace_id: workspaceId,
            document_id: ids.docNd100,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 5",
            ordinal_index: 5,
            heading: "Xử phạt người điều khiển xe ô tô vi phạm quy tắc giao thông đường bộ",
            body_text: "Quy định mức xử phạt đối với người điều khiển xe ô tô và các loại xe tương tự xe ô tô.",
            sort_order: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd100Art5Cl5,
            workspace_id: workspaceId,
            document_id: ids.docNd100,
            parent_id: ids.provNd100Art5,
            level: "CLAUSE",
            code_label: "Khoản 5",
            ordinal_index: 5,
            heading: null,
            body_text: "Phạt tiền từ 3.000.000 đồng đến 5.000.000 đồng đối với người điều khiển xe không chấp hành hiệu lệnh của đèn tín hiệu giao thông.",
            sort_order: 2,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd123Art2,
            workspace_id: workspaceId,
            document_id: ids.docNd123,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 2",
            ordinal_index: 2,
            heading: "Sửa đổi, bổ sung một số điều của Nghị định số 100/2019/NĐ-CP",
            body_text: "Điều chỉnh mức phạt tiền đối với hành vi không chấp hành hiệu lệnh của đèn tín hiệu giao thông.",
            sort_order: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd123Art2Cl34,
            workspace_id: workspaceId,
            document_id: ids.docNd123,
            parent_id: ids.provNd123Art2,
            level: "CLAUSE",
            code_label: "Khoản 34",
            ordinal_index: 34,
            heading: null,
            body_text: "Sửa đổi khoản 5 Điều 5 Nghị định số 100/2019/NĐ-CP: Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với hành vi không chấp hành hiệu lệnh của đèn tín hiệu giao thông.",
            sort_order: 2,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd168Art6,
            workspace_id: workspaceId,
            document_id: ids.docNd168,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 6",
            ordinal_index: 6,
            heading: "Xử phạt, trừ điểm giấy phép lái xe của người điều khiển xe ô tô",
            body_text: "Quy định xử phạt tiền và trừ điểm giấy phép lái xe đối với người điều khiển xe ô tô.",
            sort_order: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd168Art6Cl7,
            workspace_id: workspaceId,
            document_id: ids.docNd168,
            parent_id: ids.provNd168Art6,
            level: "CLAUSE",
            code_label: "Khoản 7",
            ordinal_index: 7,
            heading: null,
            body_text: "Phạt tiền từ 12.000.000 đồng đến 14.000.000 đồng đối với hành vi dừng xe, đỗ xe trên đường cao tốc không đúng nơi quy định; trừ 06 điểm giấy phép lái xe.",
            sort_order: 2,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd168Art6Cl9,
            workspace_id: workspaceId,
            document_id: ids.docNd168,
            parent_id: ids.provNd168Art6,
            level: "CLAUSE",
            code_label: "Khoản 9",
            ordinal_index: 9,
            heading: null,
            body_text: "Phạt tiền từ 18.000.000 đồng đến 20.000.000 đồng đối với người điều khiển xe ô tô không chấp hành hiệu lệnh của đèn tín hiệu giao thông; trừ 04 điểm giấy phép lái xe.",
            sort_order: 3,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd168Art7,
            workspace_id: workspaceId,
            document_id: ids.docNd168,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 7",
            ordinal_index: 7,
            heading: "Xử phạt, trừ điểm giấy phép lái xe của người điều khiển xe mô tô, xe gắn máy",
            body_text: "Quy định xử phạt tiền và trừ điểm giấy phép lái xe đối với người điều khiển xe mô tô, xe gắn máy.",
            sort_order: 4,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provNd168Art7Cl7,
            workspace_id: workspaceId,
            document_id: ids.docNd168,
            parent_id: ids.provNd168Art7,
            level: "CLAUSE",
            code_label: "Khoản 7",
            ordinal_index: 7,
            heading: null,
            body_text: "Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với người điều khiển xe mô tô không chấp hành hiệu lệnh của đèn tín hiệu giao thông; trừ 04 điểm giấy phép lái xe.",
            sort_order: 5,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provTt73Art4,
            workspace_id: workspaceId,
            document_id: ids.docTt73,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 4",
            ordinal_index: 4,
            heading: "Hướng dẫn quy trình lập biên bản và trừ điểm giấy phép lái xe theo Nghị định 168/2024/NĐ-CP",
            body_text: "Cảnh sát giao thông thực hiện kiểm soát và áp dụng quy trình trừ điểm giấy phép lái xe căn cứ theo Điều 6 và Điều 7 Nghị định số 168/2024/NĐ-CP.",
            sort_order: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provDraftArt1,
            workspace_id: workspaceId,
            document_id: ids.docDraft2026,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 1",
            ordinal_index: 1,
            heading: "Sửa đổi, bổ sung Khoản 7 Điều 6 Nghị định số 168/2024/NĐ-CP",
            body_text: "Sửa đổi mức xử phạt đối với hành vi dừng xe, đỗ xe trái quy định trên đường cao tốc.",
            sort_order: 1,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provDraftArt1Cl1,
            workspace_id: workspaceId,
            document_id: ids.docDraft2026,
            parent_id: ids.provDraftArt1,
            level: "CLAUSE",
            code_label: "Khoản 1",
            ordinal_index: 1,
            heading: null,
            body_text: "Sửa đổi khoản 7 Điều 6 Nghị định số 168/2024/NĐ-CP như sau: Phạt tiền từ 16.000.000 đồng đến 18.000.000 đồng đối với hành vi dừng xe, đỗ xe trên đường cao tốc không đúng nơi quy định; trừ 08 điểm giấy phép lái xe.",
            sort_order: 2,
            created_at: now,
            updated_at: null,
        },
        {
            id: ids.provDraftArt2,
            workspace_id: workspaceId,
            document_id: ids.docDraft2026,
            parent_id: null,
            level: "ARTICLE",
            code_label: "Điều 2",
            ordinal_index: 2,
            heading: "Hiệu lực thi hành",
            body_text: "Nghị định này có hiệu lực thi hành từ ngày 01 tháng 07 năm 2026.",
            sort_order: 3,
            created_at: now,
            updated_at: null,
        },
    ];

    for (const prov of provisions) {
        const exists = await findProvisionById(db, workspaceId, prov.document_id, prov.id);

        if (!exists) {
            await insertProvision(db, prov);
        }
    }
}

export async function queryDocuments(
    db: D1Database,
    workspaceId: string,
    filters: { q?: string; document_type?: string; status?: string; agency?: string },
): Promise<DocumentV1Dto[]> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicDraftingSeed(db);
    }

    const rows = await listDocumentsInWorkspace(db, workspaceId);
    const q = filters.q?.trim().toLowerCase();
    const agency = filters.agency?.trim().toLowerCase();

    return rows
        .filter((row) => {
            if (filters.document_type && row.document_type !== filters.document_type) {
                return false;
            }

            if (filters.status && row.status !== filters.status) {
                return false;
            }

            if (agency && !(row.agency ?? "").toLowerCase().includes(agency)) {
                return false;
            }

            if (q) {
                const haystack = `${row.document_number} ${row.title}`.toLowerCase();

                if (!haystack.includes(q)) {
                    return false;
                }
            }

            return true;
        })
        .map(toDocumentV1Dto);
}

export async function createDocument(
    db: D1Database,
    workspaceId: string,
    input: {
        document_number: string;
        title: string;
        document_type: DocumentType;
        agency?: string | null;
        issued_at?: string | null;
        effective_from?: string | null;
        effective_to?: string | null;
        status?: DocumentStatus;
    },
): Promise<DocumentV1Dto> {
    const documentNumber = input.document_number.trim();
    const title = input.title.trim();

    if (documentNumber.length === 0) {
        throw badRequest("document_number cannot be empty.", [
            { field: "document_number", message: "Required" },
        ]);
    }

    if (title.length === 0) {
        throw badRequest("title cannot be empty.", [{ field: "title", message: "Required" }]);
    }

    const issuedAt = validateOptionalDate(input.issued_at, "issued_at");
    const effectiveFrom = validateOptionalDate(input.effective_from, "effective_from");
    const effectiveTo = validateOptionalDate(input.effective_to, "effective_to");

    const now = new Date().toISOString();
    const row: LegalDocumentRow = {
        id: createUuid(),
        workspace_id: workspaceId,
        document_number: documentNumber,
        normalized_number: normalizeDocumentNumber(documentNumber),
        title,
        document_type: input.document_type,
        agency: input.agency?.trim() || null,
        issued_at: issuedAt,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        status: input.status ?? (input.document_type === "DRAFT" ? "DRAFT" : "ACTIVE"),
        etag_version: 1,
        created_at: now,
        updated_at: null,
    };

    await insertDocument(db, row);

    return toDocumentV1Dto(row);
}

export async function getDocumentDetailV1(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<{ document: DocumentDetailV1Dto; etagVersion: number }> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicDraftingSeed(db);
    }

    const doc = await findDocumentById(db, workspaceId, documentId);

    if (!doc) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }

    const provisions = await listProvisionsForDocument(db, workspaceId, documentId);

    return {
        document: {
            ...toDocumentV1Dto(doc),
            provisions: provisions.map(toProvisionDto),
        },
        etagVersion: doc.etag_version,
    };
}

export async function getDocumentDetailV2(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<{ document: DocumentDetailV2Dto; etagVersion: number }> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicDraftingSeed(db);
    }

    const doc = await findDocumentById(db, workspaceId, documentId);

    if (!doc) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }

    const provisions = await listProvisionsForDocument(db, workspaceId, documentId);
    const totalArticles = provisions.filter((item) => item.level === "ARTICLE").length;
    const totalClauses = provisions.filter((item) => item.level === "CLAUSE").length;
    const totalPoints = provisions.filter((item) => item.level === "POINT").length;

    return {
        document: {
            id: doc.id,
            workspace_id: doc.workspace_id,
            document_number: doc.document_number,
            title: doc.title,
            document_type: doc.document_type,
            agency: doc.agency,
            lifecycle: {
                issued_at: doc.issued_at,
                effective_from: doc.effective_from,
                effective_to: doc.effective_to,
                status: doc.status,
                is_effective_now: isEffectiveToday(doc),
            },
            stats: {
                total_articles: totalArticles,
                total_clauses: totalClauses,
                total_points: totalPoints,
            },
            provision_tree: buildProvisionTree(provisions),
        },
        etagVersion: doc.etag_version,
    };
}

export async function getDocumentRowOrThrow(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<LegalDocumentRow> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicDraftingSeed(db);
    }

    const doc = await findDocumentById(db, workspaceId, documentId);

    if (!doc) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }

    return doc;
}

export async function updateDocument(
    db: D1Database,
    current: LegalDocumentRow,
    input: {
        document_number?: string;
        title?: string;
        document_type?: DocumentType;
        agency?: string | null;
        issued_at?: string | null;
        effective_from?: string | null;
        effective_to?: string | null;
        status?: DocumentStatus;
    },
): Promise<DocumentV1Dto> {
    const nextNumber = input.document_number !== undefined ? input.document_number.trim() : current.document_number;
    const nextTitle = input.title !== undefined ? input.title.trim() : current.title;

    if (nextNumber.length === 0 || nextTitle.length === 0) {
        throw badRequest("document_number and title must be non-empty.");
    }

    const nextRow: LegalDocumentRow = {
        ...current,
        document_number: nextNumber,
        normalized_number: normalizeDocumentNumber(nextNumber),
        title: nextTitle,
        document_type: input.document_type ?? current.document_type,
        agency: input.agency !== undefined ? input.agency : current.agency,
        issued_at:
            input.issued_at !== undefined ? validateOptionalDate(input.issued_at, "issued_at") : current.issued_at,
        effective_from:
            input.effective_from !== undefined
                ? validateOptionalDate(input.effective_from, "effective_from")
                : current.effective_from,
        effective_to:
            input.effective_to !== undefined
                ? validateOptionalDate(input.effective_to, "effective_to")
                : current.effective_to,
        status: input.status ?? current.status,
        etag_version: current.etag_version + 1,
        updated_at: new Date().toISOString(),
    };

    await updateDocumentRecord(db, nextRow);

    return toDocumentV1Dto(nextRow);
}

export async function deleteDocument(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<void> {
    const deleted = await deleteDocumentRecord(db, workspaceId, documentId);

    if (!deleted) {
        throw notFound(`Document '${documentId}' not found in workspace.`);
    }
}

export async function listDocumentProvisions(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    filters: { level?: string; parent_id?: string },
): Promise<ProvisionDto[]> {
    await getDocumentRowOrThrow(db, workspaceId, documentId);
    const rows = await listProvisionsForDocument(db, workspaceId, documentId);

    return rows
        .filter((row) => {
            if (filters.level && row.level !== filters.level) {
                return false;
            }

            if (filters.parent_id && row.parent_id !== filters.parent_id) {
                return false;
            }

            return true;
        })
        .map(toProvisionDto);
}

export async function createDocumentProvision(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    input: {
        parent_id?: string | null;
        level: ProvisionLevel;
        code_label: string;
        ordinal_index: number;
        heading?: string | null;
        body_text: string;
        sort_order?: number;
    },
): Promise<{ provision: ProvisionDto; etagVersion: number }> {
    await getDocumentRowOrThrow(db, workspaceId, documentId);

    if (input.parent_id) {
        const parent = await findProvisionById(db, workspaceId, documentId, input.parent_id);

        if (!parent) {
            throw badRequest(`Parent provision '${input.parent_id}' does not exist in this document.`);
        }
    }

    const existing = await listProvisionsForDocument(db, workspaceId, documentId);
    const nextSortOrder = input.sort_order ?? existing.length + 1;
    const now = new Date().toISOString();

    const row: ProvisionRow = {
        id: createUuid(),
        workspace_id: workspaceId,
        document_id: documentId,
        parent_id: input.parent_id ?? null,
        level: input.level,
        code_label: input.code_label.trim(),
        ordinal_index: input.ordinal_index,
        heading: input.heading?.trim() || null,
        body_text: input.body_text,
        sort_order: nextSortOrder,
        created_at: now,
        updated_at: null,
    };

    await insertProvision(db, row);
    const etagVersion = await bumpDocumentEtag(db, workspaceId, documentId);

    return {
        provision: toProvisionDto(row),
        etagVersion,
    };
}

export async function getSingleProvision(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    provisionId: string,
): Promise<{ provision: ProvisionDto; etagVersion: number }> {
    const doc = await getDocumentRowOrThrow(db, workspaceId, documentId);
    const row = await findProvisionById(db, workspaceId, documentId, provisionId);

    if (!row) {
        throw notFound(`Provision '${provisionId}' not found in document '${documentId}'.`);
    }

    return {
        provision: toProvisionDto(row),
        etagVersion: doc.etag_version,
    };
}

export async function updateDocumentProvision(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    provisionId: string,
    input: {
        parent_id?: string | null;
        code_label?: string;
        ordinal_index?: number;
        heading?: string | null;
        body_text?: string;
        sort_order?: number;
    },
): Promise<{ provision: ProvisionDto; etagVersion: number }> {
    const existing = await findProvisionById(db, workspaceId, documentId, provisionId);

    if (!existing) {
        throw notFound(`Provision '${provisionId}' not found in document '${documentId}'.`);
    }

    const nextRow: ProvisionRow = {
        ...existing,
        parent_id: input.parent_id !== undefined ? input.parent_id : existing.parent_id,
        code_label: input.code_label !== undefined ? input.code_label.trim() : existing.code_label,
        ordinal_index: input.ordinal_index ?? existing.ordinal_index,
        heading: input.heading !== undefined ? input.heading : existing.heading,
        body_text: input.body_text !== undefined ? input.body_text : existing.body_text,
        sort_order: input.sort_order ?? existing.sort_order,
        updated_at: new Date().toISOString(),
    };

    await updateProvisionRecord(db, nextRow);
    const etagVersion = await bumpDocumentEtag(db, workspaceId, documentId);

    return {
        provision: toProvisionDto(nextRow),
        etagVersion,
    };
}

export async function deleteDocumentProvision(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    provisionId: string,
): Promise<void> {
    await getDocumentRowOrThrow(db, workspaceId, documentId);
    const deleted = await deleteProvisionRecord(db, workspaceId, documentId, provisionId);

    if (!deleted) {
        throw notFound(`Provision '${provisionId}' not found in document '${documentId}'.`);
    }

    await bumpDocumentEtag(db, workspaceId, documentId);
}

export async function listDocumentRevisions(
    db: D1Database,
    workspaceId: string,
    documentId: string,
): Promise<{ data: Array<{ id: string; document_id: string; revision_number: number; commit_message: string; created_by: string; created_at: string }> }> {
    await getDocumentRowOrThrow(db, workspaceId, documentId);
    const rows = await listRevisionsForDocument(db, workspaceId, documentId);

    return {
        data: rows.map((row) => ({
            id: row.id,
            document_id: row.document_id,
            revision_number: row.revision_number,
            commit_message: row.commit_message,
            created_by: row.created_by,
            created_at: row.created_at,
        })),
    };
}

export async function createDocumentRevision(
    db: D1Database,
    workspaceId: string,
    documentId: string,
    userId: string,
    commitMessage: string,
): Promise<{
    id: string;
    document_id: string;
    revision_number: number;
    commit_message: string;
    created_by: string;
    created_at: string;
}> {
    const trimmed = commitMessage.trim();

    if (trimmed.length === 0) {
        throw badRequest("commit_message cannot be empty.");
    }

    const detail = await getDocumentDetailV2(db, workspaceId, documentId);
    const existing = await listRevisionsForDocument(db, workspaceId, documentId);
    const nextNumber = (existing[0]?.revision_number ?? 0) + 1;
    const now = new Date().toISOString();

    const row: DraftRevisionRow = {
        id: createUuid(),
        workspace_id: workspaceId,
        document_id: documentId,
        revision_number: nextNumber,
        commit_message: trimmed,
        created_by: userId,
        snapshot_json: JSON.stringify(detail.document),
        created_at: now,
    };

    await insertDraftRevision(db, row);

    return {
        id: row.id,
        document_id: row.document_id,
        revision_number: row.revision_number,
        commit_message: row.commit_message,
        created_by: row.created_by,
        created_at: row.created_at,
    };
}

export async function exportWorkspaceDraftingSnapshot(
    db: D1Database,
    workspaceId: string,
): Promise<{ documents: LegalDocumentRow[]; provisions: ProvisionRow[] }> {
    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        await ensurePublicDraftingSeed(db);
    }

    const [documents, provisions] = await Promise.all([
        listDocumentsInWorkspace(db, workspaceId),
        listAllProvisionsInWorkspace(db, workspaceId),
    ]);

    return { documents, provisions };
}

export async function deleteDraftingDataForWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await deleteAllDraftingByWorkspace(db, workspaceId);
}
