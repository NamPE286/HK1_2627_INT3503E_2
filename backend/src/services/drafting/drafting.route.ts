import { Elysia, t } from "elysia";
import { getCursorSecret, getRequestContext } from "../../env";
import { assertIfMatch, formatDocumentEtag, matchesIfNoneMatch } from "../../shared/http";
import { checkIdempotency, readIdempotencyKey, saveIdempotency } from "../../shared/idempotency";
import { paginateCollection } from "../../shared/pagination";
import {
    deleteRelationsForDocument,
    removeProvisionReplica,
    syncDocumentReplica,
    syncProvisionReplica,
} from "../graph/graph.service";
import { resolveWorkspaceAccess } from "../identity/identity.service";
import {
    createDocument,
    createDocumentProvision,
    createDocumentRevision,
    deleteDocument,
    deleteDocumentProvision,
    getDocumentDetailV1,
    getDocumentDetailV2,
    getDocumentRowOrThrow,
    getSingleProvision,
    listDocumentProvisions,
    listDocumentRevisions,
    queryDocuments,
    updateDocument,
    updateDocumentProvision,
} from "./drafting.service";

const DOCUMENT_TYPE_SCHEMA = t.Union([
    t.Literal("LAW"),
    t.Literal("DECREE"),
    t.Literal("CIRCULAR"),
    t.Literal("RESOLUTION"),
    t.Literal("DRAFT"),
]);

const DOCUMENT_STATUS_SCHEMA = t.Union([
    t.Literal("DRAFT"),
    t.Literal("ACTIVE"),
    t.Literal("AMENDED"),
    t.Literal("REPLACED"),
    t.Literal("REPEALED"),
]);

const PROVISION_LEVEL_SCHEMA = t.Union([
    t.Literal("CHAPTER"),
    t.Literal("SECTION"),
    t.Literal("ARTICLE"),
    t.Literal("CLAUSE"),
    t.Literal("POINT"),
]);

export const draftingRoutes = new Elysia()
    .get("/api/v1/documents", async ({ request, query, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const items = await queryDocuments(env.DRAFTING_DB, access.workspaceId, {
            q: query.q,
            document_type: query.document_type,
            status: query.status,
            agency: query.agency,
        });

        set.headers["Cache-Control"] = "private, max-age=30";

        return paginateCollection({
            items,
            requestUrl: request.url,
            secret: getCursorSecret(env),
            allowedSortFields: ["id", "document_number", "title", "effective_from", "issued_at", "status"],
            allowedSelectFields: [
                "id",
                "workspace_id",
                "document_number",
                "title",
                "document_type",
                "agency",
                "issued_at",
                "effective_from",
                "effective_to",
                "status",
                "etag_version",
            ],
            defaultSort: "-effective_from",
            filterContext: {
                workspace: access.workspaceId,
                q: query.q ?? null,
                document_type: query.document_type ?? null,
                status: query.status ?? null,
                agency: query.agency ?? null,
            },
            query,
        });
    })
    .post(
        "/api/v1/documents",
        async ({ body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey && access.user) {
                const replay = await checkIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                });

                if (replay) {
                    set.status = replay.status;

                    if (replay.location) {
                        set.headers["Location"] = replay.location;
                    }

                    return replay.body;
                }
            }

            const doc = await createDocument(env.DRAFTING_DB, access.workspaceId, body);
            await syncDocumentReplica(env.GRAPH_DB, {
                documentId: doc.id,
                workspaceId: access.workspaceId,
                documentNumber: doc.document_number,
                status: doc.status,
            });
            const location = `/api/v1/documents/${doc.id}`;
            const etag = formatDocumentEtag(doc.id, doc.etag_version);

            set.status = 201;
            set.headers["Location"] = location;
            set.headers["ETag"] = etag;

            if (idempotencyKey && access.user) {
                await saveIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: doc,
                });
            }

            return doc;
        },
        {
            body: t.Object({
                document_number: t.String(),
                title: t.String(),
                document_type: DOCUMENT_TYPE_SCHEMA,
                agency: t.Optional(t.Union([t.String(), t.Null()])),
                issued_at: t.Optional(t.Union([t.String(), t.Null()])),
                effective_from: t.Optional(t.Union([t.String(), t.Null()])),
                effective_to: t.Optional(t.Union([t.String(), t.Null()])),
                status: t.Optional(DOCUMENT_STATUS_SCHEMA),
            }),
        },
    )
    .get("/api/v1/documents/:documentId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const { document, etagVersion } = await getDocumentDetailV1(
            env.DRAFTING_DB,
            access.workspaceId,
            params.documentId,
        );
        const etag = formatDocumentEtag(document.id, etagVersion);

        set.headers["ETag"] = etag;
        set.headers["Cache-Control"] = "private, max-age=30";
        set.headers["Deprecation"] = "true";
        set.headers["Sunset"] = "Wed, 31 Dec 2027 23:59:59 GMT";
        set.headers["Link"] = `</api/v2/documents/${document.id}>; rel="successor-version"`;

        if (matchesIfNoneMatch(request, etag)) {
            set.status = 304;

            return "";
        }

        return document;
    })
    .get("/api/v2/documents/:documentId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const { document, etagVersion } = await getDocumentDetailV2(
            env.DRAFTING_DB,
            access.workspaceId,
            params.documentId,
        );
        const etag = formatDocumentEtag(document.id, etagVersion);

        set.headers["ETag"] = etag;
        set.headers["Cache-Control"] = "private, max-age=30";

        if (matchesIfNoneMatch(request, etag)) {
            set.status = 304;

            return "";
        }

        return document;
    })
    .patch(
        "/api/v1/documents/:documentId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const current = await getDocumentRowOrThrow(env.DRAFTING_DB, access.workspaceId, params.documentId);
            const currentEtag = formatDocumentEtag(current.id, current.etag_version);

            assertIfMatch(request, currentEtag);

            const updated = await updateDocument(env.DRAFTING_DB, current, body);
            await syncDocumentReplica(env.GRAPH_DB, {
                documentId: updated.id,
                workspaceId: access.workspaceId,
                documentNumber: updated.document_number,
                status: updated.status,
            });
            set.headers["ETag"] = formatDocumentEtag(updated.id, updated.etag_version);

            return updated;
        },
        {
            body: t.Object({
                document_number: t.Optional(t.String()),
                title: t.Optional(t.String()),
                document_type: t.Optional(DOCUMENT_TYPE_SCHEMA),
                agency: t.Optional(t.Union([t.String(), t.Null()])),
                issued_at: t.Optional(t.Union([t.String(), t.Null()])),
                effective_from: t.Optional(t.Union([t.String(), t.Null()])),
                effective_to: t.Optional(t.Union([t.String(), t.Null()])),
                status: t.Optional(DOCUMENT_STATUS_SCHEMA),
            }),
        },
    )
    .delete("/api/v1/documents/:documentId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
        await deleteDocument(env.DRAFTING_DB, access.workspaceId, params.documentId);
        await deleteRelationsForDocument(env.GRAPH_DB, access.workspaceId, params.documentId);
        set.status = 204;

        return "";
    })
    .get("/api/v1/documents/:documentId/provisions", async ({ params, request, query }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const items = await listDocumentProvisions(env.DRAFTING_DB, access.workspaceId, params.documentId, {
            level: query.level,
            parent_id: query.parent_id,
        });

        return paginateCollection({
            items,
            requestUrl: request.url,
            secret: getCursorSecret(env),
            allowedSortFields: ["id", "sort_order", "ordinal_index", "level"],
            allowedSelectFields: [
                "id",
                "workspace_id",
                "document_id",
                "parent_id",
                "level",
                "code_label",
                "ordinal_index",
                "heading",
                "body_text",
                "sort_order",
            ],
            defaultSort: "sort_order",
            filterContext: {
                workspace: access.workspaceId,
                document: params.documentId,
                level: query.level ?? null,
                parent_id: query.parent_id ?? null,
            },
            query,
        });
    })
    .post(
        "/api/v1/documents/:documentId/provisions",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey && access.user) {
                const replay = await checkIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents/${params.documentId}/provisions:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                });

                if (replay) {
                    set.status = replay.status;

                    if (replay.location) {
                        set.headers["Location"] = replay.location;
                    }

                    return replay.body;
                }
            }

            const result = await createDocumentProvision(
                env.DRAFTING_DB,
                access.workspaceId,
                params.documentId,
                body,
            );
            await syncProvisionReplica(env.GRAPH_DB, {
                provisionId: result.provision.id,
                documentId: params.documentId,
                workspaceId: access.workspaceId,
                codeLabel: result.provision.code_label,
            });
            const location = `/api/v1/documents/${params.documentId}/provisions/${result.provision.id}`;
            set.status = 201;
            set.headers["Location"] = location;
            set.headers["ETag"] = formatDocumentEtag(params.documentId, result.etagVersion);

            if (idempotencyKey && access.user) {
                await saveIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents/${params.documentId}/provisions:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: result.provision,
                });
            }

            return result.provision;
        },
        {
            body: t.Object({
                parent_id: t.Optional(t.Union([t.String(), t.Null()])),
                level: PROVISION_LEVEL_SCHEMA,
                code_label: t.String(),
                ordinal_index: t.Integer({ minimum: 1 }),
                heading: t.Optional(t.Union([t.String(), t.Null()])),
                body_text: t.String(),
                sort_order: t.Optional(t.Integer({ minimum: 0 })),
            }),
        },
    )
    .get("/api/v1/documents/:documentId/provisions/:provisionId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const result = await getSingleProvision(
            env.DRAFTING_DB,
            access.workspaceId,
            params.documentId,
            params.provisionId,
        );
        set.headers["ETag"] = formatDocumentEtag(params.documentId, result.etagVersion);

        return result.provision;
    })
    .patch(
        "/api/v1/documents/:documentId/provisions/:provisionId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const doc = await getDocumentRowOrThrow(env.DRAFTING_DB, access.workspaceId, params.documentId);
            assertIfMatch(request, formatDocumentEtag(doc.id, doc.etag_version));

            const result = await updateDocumentProvision(
                env.DRAFTING_DB,
                access.workspaceId,
                params.documentId,
                params.provisionId,
                body,
            );
            set.headers["ETag"] = formatDocumentEtag(params.documentId, result.etagVersion);

            return result.provision;
        },
        {
            body: t.Object({
                parent_id: t.Optional(t.Union([t.String(), t.Null()])),
                code_label: t.Optional(t.String()),
                ordinal_index: t.Optional(t.Integer({ minimum: 1 })),
                heading: t.Optional(t.Union([t.String(), t.Null()])),
                body_text: t.Optional(t.String()),
                sort_order: t.Optional(t.Integer({ minimum: 0 })),
            }),
        },
    )
    .delete("/api/v1/documents/:documentId/provisions/:provisionId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
        await deleteDocumentProvision(env.DRAFTING_DB, access.workspaceId, params.documentId, params.provisionId);
        await removeProvisionReplica(env.GRAPH_DB, access.workspaceId, params.provisionId);
        set.status = 204;

        return "";
    })
    .get("/api/v1/documents/:documentId/revisions", async ({ params, request }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return listDocumentRevisions(env.DRAFTING_DB, access.workspaceId, params.documentId);
    })
    .post(
        "/api/v1/documents/:documentId/revisions",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey && access.user) {
                const replay = await checkIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents/${params.documentId}/revisions:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                });

                if (replay) {
                    set.status = replay.status;

                    if (replay.location) {
                        set.headers["Location"] = replay.location;
                    }

                    return replay.body;
                }
            }

            const revision = await createDocumentRevision(
                env.DRAFTING_DB,
                access.workspaceId,
                params.documentId,
                access.user!.sub,
                body.commit_message,
            );
            const location = `/api/v1/documents/${params.documentId}/revisions/${revision.id}`;
            set.status = 201;
            set.headers["Location"] = location;

            if (idempotencyKey && access.user) {
                await saveIdempotency(env.DRAFTING_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/documents/${params.documentId}/revisions:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: revision,
                });
            }

            return revision;
        },
        {
            body: t.Object({
                commit_message: t.String(),
            }),
        },
    );
