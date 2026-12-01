import { app } from "./app";
import { attachRequestContext, type WorkerEnv } from "./env";
import { createUuid } from "./shared/crypto";
import { logStructuredRequest } from "./shared/http";

export default {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
        const startedAt = Date.now();
        const correlationId = request.headers.get("X-Correlation-Id")?.trim() || `req_${createUuid().replace(/-/g, "").slice(0, 16)}`;

        attachRequestContext(request, env, correlationId);

        const response = await app.handle(request);
        const headers = new Headers(response.headers);
        headers.set("X-Correlation-Id", correlationId);

        logStructuredRequest({
            correlationId,
            method: request.method,
            path: new URL(request.url).pathname,
            status: response.status,
            durationMs: Date.now() - startedAt,
        });

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
        });
    },
};
