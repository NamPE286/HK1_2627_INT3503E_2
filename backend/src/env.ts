import type { D1Database } from "@cloudflare/workers-types";

export type WorkerEnv = {
    IDENTITY_DB: D1Database;
    DRAFTING_DB: D1Database;
    GRAPH_DB: D1Database;
    ANALYSIS_DB: D1Database;
    JWT_PRIVATE_JWK?: string;
    CURSOR_HMAC_SECRET?: string;
    DEMO_ADMIN_PASSWORD?: string;
    DEMO_DRAFTER_PASSWORD?: string;
};

export type RequestContext = {
    env: WorkerEnv;
    correlationId: string;
};

const requestEnvMap = new WeakMap<Request, RequestContext>();

export function attachRequestContext(request: Request, env: WorkerEnv, correlationId: string): void {
    requestEnvMap.set(request, { env, correlationId });
}

export function getRequestContext(request: Request): RequestContext {
    const context = requestEnvMap.get(request);

    if (!context) {
        throw new Error("Worker environment context is not attached to this request.");
    }

    return context;
}

export function getCursorSecret(env: WorkerEnv): string {
    const secret = env.CURSOR_HMAC_SECRET?.trim();

    if (secret && secret.length >= 16) {
        return secret;
    }

    return "dev-only-local-cursor-hmac-secret-change-in-prod";
}
