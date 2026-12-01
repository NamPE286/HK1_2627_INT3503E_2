import { Elysia } from "elysia";
import { getCursorSecret, getRequestContext } from "../../env";
import { computePayloadEtag } from "../../shared/http";
import { checkIdempotency, readIdempotencyKey, saveIdempotency } from "../../shared/idempotency";
import { paginateCollection } from "../../shared/pagination";
import { resolveWorkspaceAccess } from "../identity/identity.service";
import {
    computeWorkspaceAuditSummary,
    createPersistedAuditRun,
    listPersistedAuditRuns,
    runDocumentAuditV1,
    runDocumentAuditV2,
    runDocumentImpactScope,
} from "./analysis.service";

export const analysisRoutes = new Elysia()
    .get("/api/v1/analysis/audit-summary", async ({ request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, { requireWorkspaceHeader: true });
        const summary = await computeWorkspaceAuditSummary(env, access.workspaceId);
        set.headers["ETag"] = await computePayloadEtag(summary);

        return summary;
    })
    .get("/api/v1/workspaces/:workspaceId/audit-summary", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        await resolveWorkspaceAccess(env, request, { explicitWorkspaceId: params.workspaceId });
        const summary = await computeWorkspaceAuditSummary(env, params.workspaceId);
        set.headers["ETag"] = await computePayloadEtag(summary);
        set.headers["Deprecation"] = "true";
        set.headers["Sunset"] = "Wed, 31 Dec 2027 23:59:59 GMT";
        set.headers["Link"] = `</api/v1/analysis/audit-summary>; rel="successor-version"`;

        return summary;
    })
    .get("/api/v1/documents/:documentId/audit", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const report = await runDocumentAuditV1(env, access.workspaceId, params.documentId);
        set.headers["ETag"] = await computePayloadEtag(report);
        set.headers["Deprecation"] = "true";
        set.headers["Sunset"] = "Wed, 31 Dec 2027 23:59:59 GMT";
        set.headers["Link"] = `</api/v2/documents/${params.documentId}/audit>; rel="successor-version"`;

        return report;
    })
    .get("/api/v2/documents/:documentId/audit", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);
        const report = await runDocumentAuditV2(env, access.workspaceId, params.documentId);
        set.headers["ETag"] = await computePayloadEtag(report);

        return report;
    })
    .get("/api/v1/documents/:documentId/audits", async ({ params, request, query }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, { requireWorkspaceHeader: true });
        const runs = await listPersistedAuditRuns(env, access.workspaceId, params.documentId);

        const paginated = await paginateCollection({
            items: runs,
            requestUrl: request.url,
            secret: getCursorSecret(env),
            allowedSortFields: ["id", "evaluated_at", "score"],
            allowedSelectFields: [
                "id",
                "audit_run_id",
                "created_by",
                "trigger",
                "document_id",
                "score",
                "status",
                "completeness",
                "degraded_dependencies",
                "summary_metrics",
                "by_category",
                "evaluated_at",
            ],
            defaultSort: "-evaluated_at",
            filterContext: { workspace: access.workspaceId, document: params.documentId },
            query,
        });

        return {
            ...paginated,
            data: paginated.data.map(({ id: _ignored, ...rest }) => rest),
        };
    })
    .post("/api/v1/documents/:documentId/audits", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request, {
            requireWrite: true,
            requireWorkspaceHeader: true,
        });
        const idempotencyKey = readIdempotencyKey(request);

        if (idempotencyKey && access.user) {
            const replay = await checkIdempotency(env.ANALYSIS_DB, {
                userId: access.user.sub,
                route: `POST /api/v1/documents/${params.documentId}/audits:${access.workspaceId}`,
                idempotencyKey,
                payload: { documentId: params.documentId },
            });

            if (replay) {
                set.status = replay.status;

                if (replay.location) {
                    set.headers["Location"] = replay.location;
                }

                return replay.body;
            }
        }

        const report = await createPersistedAuditRun(
            env,
            access.workspaceId,
            params.documentId,
            access.user?.sub ?? null,
            "MANUAL",
        );
        const location = `/api/v1/documents/${params.documentId}/audits/${report.audit_run_id}`;
        set.status = 201;
        set.headers["Location"] = location;

        if (idempotencyKey && access.user) {
            await saveIdempotency(env.ANALYSIS_DB, {
                userId: access.user.sub,
                route: `POST /api/v1/documents/${params.documentId}/audits:${access.workspaceId}`,
                idempotencyKey,
                payload: { documentId: params.documentId },
                status: 201,
                location,
                body: report,
            });
        }

        return report;
    })
    .get("/api/v1/documents/:documentId/impact", async ({ params, request, query }) => {
        const { env } = getRequestContext(request);
        const access = await resolveWorkspaceAccess(env, request);

        return runDocumentImpactScope(env, access.workspaceId, params.documentId, query.max_depth);
    });
