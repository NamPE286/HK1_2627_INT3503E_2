import { Elysia, t } from "elysia";
import { getCursorSecret, getRequestContext } from "../../env";
import { computePayloadEtag, matchesIfNoneMatch } from "../../shared/http";
import { checkIdempotency, readIdempotencyKey, saveIdempotency } from "../../shared/idempotency";
import { paginateCollection } from "../../shared/pagination";
import { badRequest } from "../../shared/problem";
import { resolveWorkspaceAccess } from "../identity/identity.service";
import {
    createViolation,
    createViolationRule,
    deleteDocumentRelation,
    deleteProvisionRelation,
    deleteSanctionEdge,
    deleteViolation,
    getDocumentRelationsView,
    getDualModeGraph,
    getProvisionRelationsView,
    getViolationDetail,
    getViolationHistory,
    getViolationRulesAsOf,
    queryViolations,
    updateViolation,
    upsertDocumentRelation,
    upsertProvisionRelation,
    upsertSanctionEdge,
} from "./graph.service";

export const graphRoutes = new Elysia()
    .get("/api/v1/graph", async ({ request, query, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const mode = query.mode ?? "all";

        if (mode !== "sanction_change" && mode !== "document_influence" && mode !== "all") {
            throw badRequest("mode must be one of sanction_change, document_influence, or all.");
        }

        const payload = await getDualModeGraph(env.GRAPH_DB, access.workspaceId, mode);
        const etag = await computePayloadEtag(payload);

        set.headers["ETag"] = etag;
        set.headers["Cache-Control"] = "private, max-age=30";

        if (matchesIfNoneMatch(request, etag)) {
            set.status = 304;

            return "";
        }

        return payload;
    })
    .get("/api/v1/documents/:documentId/relations", async ({ params, request }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return getDocumentRelationsView(env.GRAPH_DB, access.workspaceId, params.documentId);
    })
    .put(
        "/api/v1/document-relations/:relationId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, {
                requireWrite: true,
                requireWorkspaceHeader: true,
            });
            const result = await upsertDocumentRelation(env.GRAPH_DB, access.workspaceId, params.relationId, body);
            set.status = result.created ? 201 : 200;

            return result.relation;
        },
        {
            body: t.Object({
                source_document_id: t.String(),
                target_document_id: t.String(),
                relation_type: t.String(),
                scope: t.Optional(t.Union([t.Literal("FULL"), t.Literal("PARTIAL"), t.Literal("UNKNOWN")])),
                effective_date: t.Optional(t.Union([t.String(), t.Null()])),
                evidence_text: t.Optional(t.Union([t.String(), t.Null()])),
                status: t.Optional(t.Union([t.Literal("ACCEPTED"), t.Literal("CANDIDATE"), t.Literal("CONFLICT")])),
            }),
        },
    )
    .delete("/api/v1/document-relations/:relationId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, {
            requireWrite: true,
            requireWorkspaceHeader: true,
        });
        await deleteDocumentRelation(env.GRAPH_DB, access.workspaceId, params.relationId);
        set.status = 204;

        return "";
    })
    .get("/api/v1/provisions/:provisionId/relations", async ({ params, request }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return getProvisionRelationsView(env.GRAPH_DB, access.workspaceId, params.provisionId);
    })
    .put(
        "/api/v1/provision-relations/:relationId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, {
                requireWrite: true,
                requireWorkspaceHeader: true,
            });
            const result = await upsertProvisionRelation(env.GRAPH_DB, access.workspaceId, params.relationId, body);
            set.status = result.created ? 201 : 200;

            return result.relation;
        },
        {
            body: t.Object({
                source_provision_id: t.String(),
                target_provision_id: t.String(),
                relation_type: t.String(),
                effective_date: t.Optional(t.Union([t.String(), t.Null()])),
                evidence_text: t.Optional(t.Union([t.String(), t.Null()])),
                status: t.Optional(t.Union([t.Literal("ACCEPTED"), t.Literal("CANDIDATE"), t.Literal("CONFLICT")])),
            }),
        },
    )
    .delete("/api/v1/provision-relations/:relationId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, {
            requireWrite: true,
            requireWorkspaceHeader: true,
        });
        await deleteProvisionRelation(env.GRAPH_DB, access.workspaceId, params.relationId);
        set.status = 204;

        return "";
    })
    .put(
        "/api/v1/sanction-edges/:edgeId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, {
                requireWrite: true,
                requireWorkspaceHeader: true,
            });
            const result = await upsertSanctionEdge(env.GRAPH_DB, access.workspaceId, params.edgeId, body);
            set.status = result.created ? 201 : 200;

            return result.edge;
        },
        {
            body: t.Object({
                source_document_id: t.String(),
                target_document_id: t.String(),
                violation_id: t.String(),
                direction: t.Union([
                    t.Literal("INCREASED"),
                    t.Literal("DECREASED"),
                    t.Literal("ADDED"),
                    t.Literal("REPEALED"),
                    t.Literal("UNCHANGED"),
                ]),
                delta_percent: t.Optional(t.Union([t.Number(), t.Null()])),
                summary: t.String(),
            }),
        },
    )
    .delete("/api/v1/sanction-edges/:edgeId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, {
            requireWrite: true,
            requireWorkspaceHeader: true,
        });
        await deleteSanctionEdge(env.GRAPH_DB, access.workspaceId, params.edgeId);
        set.status = 204;

        return "";
    })
    .get("/api/v1/violations", async ({ request, query }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const items = await queryViolations(env.GRAPH_DB, access.workspaceId, query.q);

        return paginateCollection({
            items,
            requestUrl: request.url,
            secret: getCursorSecret(env),
            allowedSortFields: ["id", "canonical_name", "action"],
            allowedSelectFields: [
                "id",
                "workspace_id",
                "canonical_name",
                "action",
                "target",
                "location",
                "core_conditions",
                "aliases",
            ],
            defaultSort: "canonical_name",
            filterContext: { workspace: access.workspaceId, q: query.q ?? null },
            query,
        });
    })
    .post(
        "/api/v1/violations",
        async ({ body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, {
                requireWrite: true,
                requireWorkspaceHeader: true,
            });
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey && access.user) {
                const replay = await checkIdempotency(env.GRAPH_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/violations:${access.workspaceId}`,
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

            const violation = await createViolation(env.GRAPH_DB, access.workspaceId, body);
            const location = `/api/v1/violations/${violation.id}`;
            set.status = 201;
            set.headers["Location"] = location;

            if (idempotencyKey && access.user) {
                await saveIdempotency(env.GRAPH_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/violations:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: violation,
                });
            }

            return violation;
        },
        {
            body: t.Object({
                canonical_name: t.String(),
                action: t.String(),
                target: t.Optional(t.Union([t.String(), t.Null()])),
                location: t.Optional(t.Union([t.String(), t.Null()])),
                core_conditions: t.Optional(t.Union([t.String(), t.Null()])),
                source_document_id: t.Optional(t.Union([t.String(), t.Null()])),
                aliases: t.Optional(t.Array(t.String())),
            }),
        },
    )
    .get("/api/v1/violations/:violationId", async ({ params, request }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return getViolationDetail(env.GRAPH_DB, access.workspaceId, params.violationId);
    })
    .patch(
        "/api/v1/violations/:violationId",
        async ({ params, body, request }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });

            return updateViolation(env.GRAPH_DB, access.workspaceId, params.violationId, body);
        },
        {
            body: t.Object({
                canonical_name: t.Optional(t.String()),
                action: t.Optional(t.String()),
                target: t.Optional(t.Union([t.String(), t.Null()])),
                location: t.Optional(t.Union([t.String(), t.Null()])),
                core_conditions: t.Optional(t.Union([t.String(), t.Null()])),
                aliases: t.Optional(t.Array(t.String())),
            }),
        },
    )
    .delete("/api/v1/violations/:violationId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
        await deleteViolation(env.GRAPH_DB, access.workspaceId, params.violationId);
        set.status = 204;

        return "";
    })
    .get("/api/v1/violations/:violationId/rules", async ({ params, request, query }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return getViolationRulesAsOf(env.GRAPH_DB, access.workspaceId, params.violationId, query.as_of);
    })
    .post(
        "/api/v1/violations/:violationId/rules",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const access = await resolveWorkspaceAccess(env, request, { requireWrite: true });
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey && access.user) {
                const replay = await checkIdempotency(env.GRAPH_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/violations/${params.violationId}/rules:${access.workspaceId}`,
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

            const rule = await createViolationRule(env.GRAPH_DB, access.workspaceId, params.violationId, body);
            const location = `/api/v1/violations/${params.violationId}/rules/${rule.id}`;
            set.status = 201;
            set.headers["Location"] = location;

            if (idempotencyKey && access.user) {
                await saveIdempotency(env.GRAPH_DB, {
                    userId: access.user.sub,
                    route: `POST /api/v1/violations/${params.violationId}/rules:${access.workspaceId}`,
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: rule,
                });
            }

            return rule;
        },
        {
            body: t.Object({
                lineage_id: t.String(),
                document_id: t.String(),
                provision_id: t.String(),
                effective_from: t.String(),
                effective_to: t.Optional(t.Union([t.String(), t.Null()])),
                sanction: t.Object({
                    fine_min: t.Integer({ minimum: 0 }),
                    fine_max: t.Integer({ minimum: 0 }),
                    currency: t.String(),
                    point_deduction_applicability: t.Union([
                        t.Literal("APPLIES"),
                        t.Literal("NOT_APPLICABLE"),
                        t.Literal("UNKNOWN"),
                    ]),
                    points_deducted: t.Union([t.Integer(), t.Null()]),
                    additional_sanctions: t.Array(
                        t.Object({
                            effect_type: t.Union([
                                t.Literal("LICENSE_SUSPENSION"),
                                t.Literal("LICENSE_POINT_DEDUCTION"),
                                t.Literal("VEHICLE_CONFISCATION"),
                                t.Literal("OTHER"),
                            ]),
                            duration_min_months: t.Union([t.Integer(), t.Null()]),
                            duration_max_months: t.Union([t.Integer(), t.Null()]),
                            details: t.Union([t.String(), t.Null()]),
                        }),
                    ),
                    remedial_measures: t.Array(t.String()),
                }),
            }),
        },
    )
    .get("/api/v1/violations/:violationId/history", async ({ params, request }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return getViolationHistory(env.GRAPH_DB, access.workspaceId, params.violationId);
    });
