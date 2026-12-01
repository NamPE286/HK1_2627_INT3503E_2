import { Elysia, t } from "elysia";
import { getCursorSecret, getRequestContext } from "../../env";
import { getPublicJwks } from "../../shared/crypto";
import { checkIdempotency, readIdempotencyKey, saveIdempotency } from "../../shared/idempotency";
import { paginateCollection } from "../../shared/pagination";
import { deleteAnalysisDataForWorkspace } from "../analysis/analysis.service";
import { deleteDraftingDataForWorkspace, seedDraftingSampleCorpus } from "../drafting/drafting.service";
import { deleteGraphDataForWorkspace, seedGraphSampleCorpus } from "../graph/graph.service";
import {
    createNewWorkspace,
    finalizeWorkspaceDeletion,
    getAdminPlatformStats,
    getCurrentUserProfile,
    getWorkspaceDetails,
    initiateWorkspaceDeletionSaga,
    listAccessibleWorkspaces,
    listMembersOfWorkspace,
    loginUser,
    logoutSession,
    markWorkspaceSeedCompleted,
    refreshSessionTokens,
    registerUser,
    removeMemberFromWorkspace,
    requireAuthenticatedUser,
    updateWorkspaceDetails,
    upsertMemberInWorkspace,
} from "./identity.service";

export const identityRoutes = new Elysia()
    .get("/.well-known/jwks.json", async ({ request, set }) => {
        const { env } = getRequestContext(request);
        set.headers["Cache-Control"] = "public, max-age=300";

        return getPublicJwks(env);
    })
    .post(
        "/api/v1/auth/register",
        async ({ body, request, set }) => {
            const { env } = getRequestContext(request);
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey) {
                const replay = await checkIdempotency(env.IDENTITY_DB, {
                    userId: "public:register",
                    route: "POST /api/v1/auth/register",
                    idempotencyKey,
                    payload: { email: body.email.trim().toLowerCase(), full_name: body.full_name.trim() },
                });

                if (replay) {
                    set.status = replay.status;

                    if (replay.location) {
                        set.headers["Location"] = replay.location;
                    }

                    return replay.body;
                }
            }

            const user = await registerUser(env, body);
            const location = `/api/v1/users/${user.id}`;
            set.status = 201;
            set.headers["Location"] = location;

            if (idempotencyKey) {
                await saveIdempotency(env.IDENTITY_DB, {
                    userId: "public:register",
                    route: "POST /api/v1/auth/register",
                    idempotencyKey,
                    payload: { email: body.email.trim().toLowerCase(), full_name: body.full_name.trim() },
                    status: 201,
                    location,
                    body: user,
                });
            }

            return user;
        },
        {
            body: t.Object({
                email: t.String(),
                password: t.String(),
                full_name: t.String(),
            }),
        },
    )
    .post(
        "/api/v1/auth/login",
        async ({ body, request }) => {
            const { env } = getRequestContext(request);

            return loginUser(env, body);
        },
        {
            body: t.Object({
                email: t.String(),
                password: t.String(),
            }),
        },
    )
    .post(
        "/api/v1/auth/refresh",
        async ({ body, request }) => {
            const { env } = getRequestContext(request);

            return refreshSessionTokens(env, body.refresh_token);
        },
        {
            body: t.Object({
                refresh_token: t.String(),
            }),
        },
    )
    .post(
        "/api/v1/auth/logout",
        async ({ body, request, set }) => {
            const { env } = getRequestContext(request);
            await logoutSession(env, body.refresh_token);
            set.status = 204;

            return "";
        },
        {
            body: t.Object({
                refresh_token: t.String(),
            }),
        },
    )
    .get("/api/v1/auth/me", async ({ request }) => {
        const { env } = getRequestContext(request);
        const claims = await requireAuthenticatedUser(env, request);

        return getCurrentUserProfile(env, claims);
    })
    .get("/api/v1/admin/stats", async ({ request }) => {
        const { env } = getRequestContext(request);
        const claims = await requireAuthenticatedUser(env, request);

        return getAdminPlatformStats(env, claims);
    })
    .get("/api/v1/workspaces", async ({ request, query }) => {
        const { env } = getRequestContext(request);
        const claims = await requireAuthenticatedUser(env, request);
        const items = await listAccessibleWorkspaces(env, claims);

        return paginateCollection({
            items,
            requestUrl: request.url,
            secret: getCursorSecret(env),
            allowedSortFields: ["id", "name", "status", "created_at"],
            allowedSelectFields: [
                "id",
                "owner_user_id",
                "name",
                "description",
                "domain",
                "status",
                "provisioning",
                "is_public_default",
                "created_at",
                "updated_at",
            ],
            defaultSort: "-created_at",
            filterContext: { user: claims.sub },
            query,
        });
    })
    .post(
        "/api/v1/workspaces",
        async ({ body, request, set }) => {
            const { env } = getRequestContext(request);
            const claims = await requireAuthenticatedUser(env, request);
            const idempotencyKey = readIdempotencyKey(request);

            if (idempotencyKey) {
                const replay = await checkIdempotency(env.IDENTITY_DB, {
                    userId: claims.sub,
                    route: "POST /api/v1/workspaces",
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

            const workspace = await createNewWorkspace(env, claims, body);

            if (body.seed_sample === true) {
                try {
                    await Promise.all([
                        seedDraftingSampleCorpus(env.DRAFTING_DB, workspace.id),
                        seedGraphSampleCorpus(env.GRAPH_DB, workspace.id),
                    ]);
                    await markWorkspaceSeedCompleted(env, workspace.id, {
                        "drafting-catalog-service": "DONE",
                        "knowledge-graph-service": "DONE",
                    });
                } catch {
                    await markWorkspaceSeedCompleted(env, workspace.id, {
                        "drafting-catalog-service": "FAILED",
                        "knowledge-graph-service": "FAILED",
                    });
                }
            }

            const location = `/api/v1/workspaces/${workspace.id}`;
            set.status = 201;
            set.headers["Location"] = location;

            if (idempotencyKey) {
                await saveIdempotency(env.IDENTITY_DB, {
                    userId: claims.sub,
                    route: "POST /api/v1/workspaces",
                    idempotencyKey,
                    payload: body,
                    status: 201,
                    location,
                    body: workspace,
                });
            }

            return workspace;
        },
        {
            body: t.Object({
                name: t.String(),
                description: t.Optional(t.String()),
                domain: t.Optional(t.String()),
                seed_sample: t.Optional(t.Boolean()),
            }),
        },
    )
    .get("/api/v1/workspaces/:workspaceId", async ({ params, request }) => {
        const { env } = getRequestContext(request);

        return getWorkspaceDetails(env, request, params.workspaceId);
    })
    .patch(
        "/api/v1/workspaces/:workspaceId",
        async ({ params, body, request }) => {
            const { env } = getRequestContext(request);

            return updateWorkspaceDetails(env, request, params.workspaceId, body);
        },
        {
            body: t.Object({
                name: t.Optional(t.String()),
                description: t.Optional(t.Union([t.String(), t.Null()])),
                domain: t.Optional(t.Union([t.String(), t.Null()])),
            }),
        },
    )
    .delete("/api/v1/workspaces/:workspaceId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        const deletingWorkspace = await initiateWorkspaceDeletionSaga(env, request, params.workspaceId);

        await Promise.all([
            deleteDraftingDataForWorkspace(env.DRAFTING_DB, params.workspaceId),
            deleteGraphDataForWorkspace(env.GRAPH_DB, params.workspaceId),
            deleteAnalysisDataForWorkspace(env.ANALYSIS_DB, params.workspaceId),
        ]);
        await finalizeWorkspaceDeletion(env, params.workspaceId);

        set.status = 202;

        return deletingWorkspace;
    })
    .get("/api/v1/workspaces/:workspaceId/members", async ({ params, request }) => {
        const { env } = getRequestContext(request);

        return listMembersOfWorkspace(env, request, params.workspaceId);
    })
    .put(
        "/api/v1/workspaces/:workspaceId/members/:userId",
        async ({ params, body, request, set }) => {
            const { env } = getRequestContext(request);
            const result = await upsertMemberInWorkspace(
                env,
                request,
                params.workspaceId,
                params.userId,
                body.member_role,
            );
            set.status = result.created ? 201 : 200;

            return result.member;
        },
        {
            body: t.Object({
                member_role: t.Union([t.Literal("OWNER"), t.Literal("EDITOR"), t.Literal("VIEWER")]),
            }),
        },
    )
    .delete("/api/v1/workspaces/:workspaceId/members/:userId", async ({ params, request, set }) => {
        const { env } = getRequestContext(request);
        await removeMemberFromWorkspace(env, request, params.workspaceId, params.userId);
        set.status = 204;

        return "";
    });
