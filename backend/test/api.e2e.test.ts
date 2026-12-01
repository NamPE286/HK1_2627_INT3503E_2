import { describe, expect, test } from "bun:test";
import worker from "../src/index";
import { createTestWorkerEnv } from "./d1-test-db";

const BASE_URL = "http://localhost:8080";

async function callApi(
    env: ReturnType<typeof createTestWorkerEnv>,
    path: string,
    init: RequestInit = {},
): Promise<Response> {
    const request = new Request(`${BASE_URL}${path}`, init);

    return worker.fetch(request, env);
}

describe("Soạn Luật Studio SOA Backend (Cloudflare Workers + 4 Isolated D1 Databases)", () => {
    test("Health, Readiness, JWKS, Swagger UI, and OpenAPI contract endpoints work", async () => {
        const env = createTestWorkerEnv();

        const health = await callApi(env, "/healthz");
        expect(health.status).toBe(200);
        expect(health.headers.get("X-Correlation-Id")).toBeTruthy();
        expect((await health.json()) as Record<string, unknown>).toMatchObject({ status: "ok" });

        const ready = await callApi(env, "/ready");
        expect(ready.status).toBe(200);
        expect((await ready.json()) as Record<string, unknown>).toMatchObject({
            status: "ready",
            checks: {
                identity_db: "ok",
                drafting_db: "ok",
                graph_db: "ok",
                analysis_db: "ok",
            },
        });

        const jwks = await callApi(env, "/.well-known/jwks.json");
        expect(jwks.status).toBe(200);
        const jwksBody = (await jwks.json()) as { keys: Array<{ kty: string; alg: string }> };
        expect(jwksBody.keys.length).toBe(1);
        expect(jwksBody.keys[0].alg).toBe("RS256");

        const spec = await callApi(env, "/openapi.yaml");
        expect(spec.status).toBe(200);
        expect(await spec.text()).toContain("openapi: 3.1.0");

        const docs = await callApi(env, "/docs");
        expect(docs.status).toBe(200);
        expect(await docs.text()).toContain("SwaggerUIBundle");
    });

    test("Auth lifecycle (register, login, refresh in body, 422 access-as-refresh, RBAC 403/200, logout)", async () => {
        const env = createTestWorkerEnv();

        const regRes = await callApi(env, "/api/v1/auth/register", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": "reg-key-00000001",
            },
            body: JSON.stringify({
                email: "lawmaker@example.com",
                password: "StrongPassword123",
                full_name: "Nguyễn Văn Luật",
            }),
        });
        expect(regRes.status).toBe(201);
        expect(regRes.headers.get("Location")).toBeTruthy();

        const regReplay = await callApi(env, "/api/v1/auth/register", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": "reg-key-00000001",
            },
            body: JSON.stringify({
                email: "lawmaker@example.com",
                password: "StrongPassword123",
                full_name: "Nguyễn Văn Luật",
            }),
        });
        expect(regReplay.status).toBe(201);

        const regConflict = await callApi(env, "/api/v1/auth/register", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": "reg-key-00000001",
            },
            body: JSON.stringify({
                email: "other@example.com",
                password: "StrongPassword123",
                full_name: "Khác Payload",
            }),
        });
        expect(regConflict.status).toBe(409);
        expect(regConflict.headers.get("Content-Type")).toContain("application/problem+json");

        const loginRes = await callApi(env, "/api/v1/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "lawmaker@example.com",
                password: "StrongPassword123",
            }),
        });
        expect(loginRes.status).toBe(200);
        const tokens = (await loginRes.json()) as { access_token: string; refresh_token: string };

        const unauthMe = await callApi(env, "/api/v1/auth/me");
        expect(unauthMe.status).toBe(401);
        expect(unauthMe.headers.get("Content-Type")).toContain("application/problem+json");

        const forbiddenAdmin = await callApi(env, "/api/v1/admin/stats", {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        expect(forbiddenAdmin.status).toBe(403);
        expect(forbiddenAdmin.headers.get("Content-Type")).toContain("application/problem+json");

        const wrongTokenType = await callApi(env, "/api/v1/auth/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: tokens.access_token }),
        });
        expect(wrongTokenType.status).toBe(422);

        const rotated = await callApi(env, "/api/v1/auth/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: tokens.refresh_token }),
        });
        expect(rotated.status).toBe(200);
        const rotatedTokens = (await rotated.json()) as { access_token: string; refresh_token: string };

        const logoutRes = await callApi(env, "/api/v1/auth/logout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: rotatedTokens.refresh_token }),
        });
        expect(logoutRes.status).toBe(204);

        const adminLogin = await callApi(env, "/api/v1/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "admin@soanluat.vn",
                password: "AdminTestPassword@2026",
            }),
        });
        const adminTokens = (await adminLogin.json()) as { access_token: string };

        const adminStats = await callApi(env, "/api/v1/admin/stats", {
            headers: { Authorization: `Bearer ${adminTokens.access_token}` },
        });
        expect(adminStats.status).toBe(200);
        const statsBody = (await adminStats.json()) as { total_users: number; total_workspaces: number };
        expect(statsBody.total_users).toBeGreaterThanOrEqual(3);
    });

    test("End-to-end business workflow: Workspace Saga -> Drafting v1/v2 + ETag + Cursor -> Logic Audit 16 rules -> Cascading Impact -> Violations as-of", async () => {
        const env = createTestWorkerEnv();

        const loginRes = await callApi(env, "/api/v1/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "drafter@soanluat.vn",
                password: "DrafterTestPassword@2026",
            }),
        });
        expect(loginRes.status).toBe(200);
        const { access_token: token } = (await loginRes.json()) as { access_token: string };

        // 1. Create seeded workspace (Saga PROVISIONING -> READY)
        const wsRes = await callApi(env, "/api/v1/workspaces", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "Idempotency-Key": "ws-create-0000001",
            },
            body: JSON.stringify({
                name: "Dự án sửa đổi NĐ 168/2024",
                domain: "road-traffic-law",
                seed_sample: true,
            }),
        });
        expect(wsRes.status).toBe(201);
        const wsCreated = (await wsRes.json()) as { id: string; status: string };
        expect(wsCreated.status).toBe("PROVISIONING");

        const wsAfter = await callApi(env, `/api/v1/workspaces/${wsCreated.id}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const wsReady = (await wsAfter.json()) as { status: string; provisioning: Record<string, string> };
        expect(wsReady.status).toBe("READY");
        expect(wsReady.provisioning["drafting-catalog-service"]).toBe("DONE");
        expect(wsReady.provisioning["knowledge-graph-service"]).toBe("DONE");

        // 2. Dual security check: providing X-Workspace-Id without JWT returns 401
        const unauthPrivate = await callApi(env, "/api/v1/documents", {
            headers: { "X-Workspace-Id": wsCreated.id },
        });
        expect(unauthPrivate.status).toBe(401);

        // 3. List seeded documents with cursor pagination + sparse fieldsets (always includes id)
        const docsPage1 = await callApi(
            env,
            "/api/v1/documents?strategy=cursor&limit=2&sort=-effective_from&fields=document_number,status",
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    "X-Workspace-Id": wsCreated.id,
                },
            },
        );
        expect(docsPage1.status).toBe(200);
        const page1Body = (await docsPage1.json()) as {
            data: Array<{ id: string; document_number: string; status: string; title?: string }>;
            pagination: { has_more: boolean; next_cursor: string | null };
        };
        expect(page1Body.data.length).toBe(2);
        expect(page1Body.data[0].id).toBeTruthy();
        expect(page1Body.data[0].title).toBeUndefined();
        expect(page1Body.pagination.has_more).toBe(true);

        // Tampered cursor / mismatched filter context returns 400 RFC 9457
        const badCursorRes = await callApi(
            env,
            `/api/v1/documents?strategy=cursor&limit=2&sort=document_number&cursor=${encodeURIComponent(page1Body.pagination.next_cursor!)}`,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    "X-Workspace-Id": wsCreated.id,
                },
            },
        );
        expect(badCursorRes.status).toBe(400);
        expect(badCursorRes.headers.get("Content-Type")).toContain("application/problem+json");

        // Locate seeded Draft 01/2026/NĐ-CP
        const draftSearch = await callApi(env, "/api/v1/documents?q=01/2026", {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        const draftList = (await draftSearch.json()) as { data: Array<{ id: string }> };
        const draftId = draftList.data[0].id;

        // 4. Compare v1 (deprecated) vs v2 (lifecycle + provision_tree) + ETag 304 + If-Match 412
        const docV1 = await callApi(env, `/api/v1/documents/${draftId}`, {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        expect(docV1.status).toBe(200);
        expect(docV1.headers.get("Deprecation")).toBe("true");
        expect(docV1.headers.get("Sunset")).toBeTruthy();
        const etag = docV1.headers.get("ETag")!;

        const notModified = await callApi(env, `/api/v2/documents/${draftId}`, {
            headers: {
                Authorization: `Bearer ${token}`,
                "X-Workspace-Id": wsCreated.id,
                "If-None-Match": etag,
            },
        });
        expect(notModified.status).toBe(304);

        const docV2 = await callApi(env, `/api/v2/documents/${draftId}`, {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        const v2Body = (await docV2.json()) as {
            lifecycle: { status: string };
            stats: { total_articles: number };
            provision_tree: unknown[];
        };
        expect(v2Body.lifecycle.status).toBe("DRAFT");
        expect(v2Body.stats.total_articles).toBeGreaterThanOrEqual(2);
        expect(v2Body.provision_tree.length).toBeGreaterThanOrEqual(2);

        const stalePatch = await callApi(env, `/api/v1/documents/${draftId}`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "X-Workspace-Id": wsCreated.id,
                "Content-Type": "application/json",
                "If-Match": '"stale-etag"',
            },
            body: JSON.stringify({ title: "Should fail 412" }),
        });
        expect(stalePatch.status).toBe(412);

        // 5. Inject a provision with an inverted fine range & broken internal reference -> Audit detects errors
        const badProvRes = await callApi(env, `/api/v1/documents/${draftId}/provisions`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "X-Workspace-Id": wsCreated.id,
                "Content-Type": "application/json",
                "Idempotency-Key": "prov-create-0001",
            },
            body: JSON.stringify({
                level: "ARTICLE",
                code_label: "Điều 3",
                ordinal_index: 3,
                body_text:
                    "Phạt tiền từ 20.000.000 đồng đến 10.000.000 đồng theo quy định tại Điều 99 nghị định này; trừ 15 điểm giấy phép lái xe.",
            }),
        });
        expect(badProvRes.status).toBe(201);

        const auditV2 = await callApi(env, `/api/v2/documents/${draftId}/audit`, {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        expect(auditV2.status).toBe(200);
        const auditBody = (await auditV2.json()) as {
            status: string;
            summary_metrics: { error_count: number };
            by_category: Record<string, Array<{ code: string }>>;
        };
        expect(auditBody.status).toBe("FAIL");
        expect(auditBody.summary_metrics.error_count).toBeGreaterThanOrEqual(2);

        // Persist AuditRunReport
        const persistRun = await callApi(env, `/api/v1/documents/${draftId}/audits`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "X-Workspace-Id": wsCreated.id,
                "Idempotency-Key": "audit-run-000001",
            },
        });
        expect(persistRun.status).toBe(201);
        const persistedBody = (await persistRun.json()) as { audit_run_id: string; trigger: string };
        expect(persistedBody.audit_run_id).toBeTruthy();
        expect(persistedBody.trigger).toBe("MANUAL");

        // 6. Cascading Impact Scope Analysis (Draft 01/2026 -> NĐ 168/2024 -> TT 73/2024)
        const impactRes = await callApi(env, `/api/v1/documents/${draftId}/impact?max_depth=3`, {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        expect(impactRes.status).toBe(200);
        const impactBody = (await impactRes.json()) as {
            direct_impacts: Array<{ document_number: string }>;
            indirect_impacts: Array<{ document_number: string; depth: number }>;
        };
        expect(impactBody.direct_impacts.some((d) => d.document_number === "168/2024/NĐ-CP")).toBe(true);
        expect(impactBody.indirect_impacts.some((d) => d.document_number === "73/2024/TT-BCA" && d.depth === 2)).toBe(
            true,
        );

        // 7. Graph local reference replica check (unknown reference returns 422 unknown-reference)
        const badRel = await callApi(env, "/api/v1/document-relations/00000000-0000-4000-8000-000000009999", {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${token}`,
                "X-Workspace-Id": wsCreated.id,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                source_document_id: draftId,
                target_document_id: "00000000-0000-4000-8000-000000008888",
                relation_type: "AMENDS",
            }),
        });
        expect(badRel.status).toBe(422);
        const badRelBody = (await badRel.json()) as { type: string };
        expect(badRelBody.type).toContain("unknown-reference");

        // 8. Canonical audit-summary vs deprecated route
        const canonicalSummary = await callApi(env, "/api/v1/analysis/audit-summary", {
            headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": wsCreated.id },
        });
        expect(canonicalSummary.status).toBe(200);

        const deprecatedSummary = await callApi(env, `/api/v1/workspaces/${wsCreated.id}/audit-summary`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(deprecatedSummary.status).toBe(200);
        expect(deprecatedSummary.headers.get("Deprecation")).toBe("true");

        // 9. Public corpus temporal as-of query (2022 vs 2025) & typed SanctionSemanticDiff
        const publicViolations = await callApi(env, "/api/v1/violations?q=đèn đỏ");
        expect(publicViolations.status).toBe(200);
        const violList = (await publicViolations.json()) as { data: Array<{ id: string }> };
        const redLightId = violList.data[0].id;

        const rules2022 = await callApi(env, `/api/v1/violations/${redLightId}/rules?as_of=2022-06-01`);
        expect(rules2022.status).toBe(200);
        const body2022 = (await rules2022.json()) as {
            lineages: Array<{
                lineage: { vehicle_type: string };
                applicable_rule: { sanction: { fine_min: number; point_deduction_applicability: string } } | null;
            }>;
        };
        const car2022 = body2022.lineages.find((l) => l.lineage.vehicle_type === "CAR");
        expect(car2022?.applicable_rule?.sanction.fine_min).toBe(4_000_000);
        expect(car2022?.applicable_rule?.sanction.point_deduction_applicability).toBe("NOT_APPLICABLE");

        const rules2025 = await callApi(env, `/api/v1/violations/${redLightId}/rules?as_of=2025-06-01`);
        const body2025 = (await rules2025.json()) as typeof body2022;
        const car2025 = body2025.lineages.find((l) => l.lineage.vehicle_type === "CAR");
        expect(car2025?.applicable_rule?.sanction.fine_min).toBe(18_000_000);
        expect(car2025?.applicable_rule?.sanction.point_deduction_applicability).toBe("APPLIES");

        const historyRes = await callApi(env, `/api/v1/violations/${redLightId}/history`);
        expect(historyRes.status).toBe(200);
        const historyBody = (await historyRes.json()) as {
            timelines: Array<{ change_events: Array<{ semantic_diff: { fine_min_before: number; fine_min_after: number } }> }>;
        };
        expect(historyBody.timelines[0].change_events[0].semantic_diff.fine_min_before).toBe(3_000_000);

        // 10. Workspace deletion Saga returns 202 Accepted (status: DELETING) -> subsequent GET returns 404
        const delWs = await callApi(env, `/api/v1/workspaces/${wsCreated.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(delWs.status).toBe(202);
        expect(((await delWs.json()) as { status: string }).status).toBe("DELETING");

        const getAfterDelete = await callApi(env, `/api/v1/workspaces/${wsCreated.id}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(getAfterDelete.status).toBe(404);
    });
});
