import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { getRequestContext } from "./env";
import { OPENAPI_YAML } from "./generated/openapi-spec";
import { analysisRoutes } from "./services/analysis/analysis.route";
import { draftingRoutes } from "./services/drafting/drafting.route";
import { graphRoutes } from "./services/graph/graph.route";
import { identityRoutes } from "./services/identity/identity.route";
import { createProblemDetails, createProblemResponse, ProblemError } from "./shared/problem";

const SWAGGER_UI_HTML = `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Soạn Luật Studio API — Swagger UI</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
        window.ui = SwaggerUIBundle({
            url: "/openapi.yaml",
            dom_id: "#swagger-ui",
            deepLinking: true,
            persistAuthorization: true
        });
    </script>
</body>
</html>`;

export const app = new Elysia({ aot: false })
    .use(
        cors({
            origin: true,
            credentials: true,
            methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
            allowedHeaders: [
                "Content-Type",
                "Authorization",
                "X-Workspace-Id",
                "X-Correlation-Id",
                "Idempotency-Key",
                "If-Match",
                "If-None-Match",
            ],
            exposeHeaders: [
                "Location",
                "ETag",
                "X-Correlation-Id",
                "Deprecation",
                "Sunset",
                "Link",
                "Retry-After",
            ],
        }),
    )
    .onAfterHandle(({ request, set }) => {
        try {
            const { correlationId } = getRequestContext(request);
            set.headers["X-Correlation-Id"] = correlationId;
        } catch {
            // Request originated outside attached Worker context.
        }
    })
    .get("/", ({ set }) => {
        set.headers["Content-Type"] = "text/html; charset=utf-8";

        return SWAGGER_UI_HTML;
    })
    .get("/docs", ({ set }) => {
        set.headers["Content-Type"] = "text/html; charset=utf-8";

        return SWAGGER_UI_HTML;
    })
    .get("/openapi.yaml", ({ set }) => {
        set.headers["Content-Type"] = "application/yaml; charset=utf-8";
        set.headers["Cache-Control"] = "public, max-age=60";

        return OPENAPI_YAML;
    })
    .get("/healthz", () => ({
        status: "ok",
        service: "soan-luat-soa-gateway",
        version: "3.1.0",
    }))
    .get("/ready", async ({ request }) => {
        const { env, correlationId } = getRequestContext(request);
        const checks: Record<string, string> = {};
        let healthy = true;

        const bindings = [
            ["identity_db", env.IDENTITY_DB],
            ["drafting_db", env.DRAFTING_DB],
            ["graph_db", env.GRAPH_DB],
            ["analysis_db", env.ANALYSIS_DB],
        ] as const;

        for (const [name, db] of bindings) {
            try {
                await db.prepare("SELECT 1 AS ok").first();
                checks[name] = "ok";
            } catch {
                checks[name] = "unavailable";
                healthy = false;
            }
        }

        if (!healthy) {
            const problem = createProblemDetails({
                status: 503,
                typeSlug: "service-unavailable",
                title: "Service Unavailable",
                detail: "One or more Cloudflare D1 database bindings are unavailable.",
                instance: "/ready",
                correlationId,
            });

            return createProblemResponse(problem, { "Retry-After": "10" });
        }

        return {
            status: "ready",
            checks,
        };
    })
    .use(identityRoutes)
    .use(draftingRoutes)
    .use(graphRoutes)
    .use(analysisRoutes)
    .onError(({ code, error, request }) => {
        let correlationId = "req_unknown";

        try {
            correlationId = getRequestContext(request).correlationId;
        } catch {
            correlationId = request.headers.get("X-Correlation-Id")?.trim() || "req_unknown";
        }

        const instance = new URL(request.url).pathname;

        if (error instanceof ProblemError) {
            const problem = createProblemDetails({
                status: error.status,
                typeSlug: error.typeSlug,
                title: error.title,
                detail: error.detail,
                instance,
                correlationId,
                errors: error.errors,
            });

            return createProblemResponse(problem, error.headers);
        }

        if (code === "VALIDATION" || code === "PARSE") {
            const detail = error instanceof Error ? error.message : "Request validation failed.";
            const problem = createProblemDetails({
                status: 400,
                typeSlug: "validation-error",
                title: "Validation Failed",
                detail,
                instance,
                correlationId,
            });

            return createProblemResponse(problem);
        }

        if (code === "NOT_FOUND") {
            const problem = createProblemDetails({
                status: 404,
                typeSlug: "not-found",
                title: "Not Found",
                detail: `Route '${instance}' was not found.`,
                instance,
                correlationId,
            });

            return createProblemResponse(problem);
        }

        console.error(
            JSON.stringify({
                level: "error",
                correlation_id: correlationId,
                instance,
                message: error instanceof Error ? error.message : String(error),
            }),
        );

        const problem = createProblemDetails({
            status: 500,
            typeSlug: "internal-server-error",
            title: "Internal Server Error",
            detail: "An unexpected internal error occurred.",
            instance,
            correlationId,
        });

        return createProblemResponse(problem);
    });
