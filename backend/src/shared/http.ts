import { sha256Hex } from "./crypto";
import { preconditionFailed } from "./problem";

export function formatDocumentEtag(documentId: string, etagVersion: number): string {
    return `"doc-${documentId}-v${etagVersion}"`;
}

export async function computePayloadEtag(payload: unknown): Promise<string> {
    const hash = await sha256Hex(JSON.stringify(payload));

    return `"${hash.slice(0, 24)}"`;
}

export function matchesIfNoneMatch(request: Request, etag: string): boolean {
    const header = request.headers.get("If-None-Match")?.trim();

    if (!header) {
        return false;
    }

    if (header === "*") {
        return true;
    }

    const candidates = header.split(",").map((item) => item.trim());

    return candidates.includes(etag) || candidates.includes(`W/${etag}`);
}

export function assertIfMatch(request: Request, currentEtag: string): void {
    const header = request.headers.get("If-Match")?.trim();

    if (!header || header === "*") {
        return;
    }

    const candidates = header.split(",").map((item) => item.trim());

    if (!candidates.includes(currentEtag)) {
        throw preconditionFailed(
            `Resource ETag mismatch. Expected ${currentEtag} before modifying this resource.`,
        );
    }
}

export function logStructuredRequest(entry: {
    correlationId: string;
    method: string;
    path: string;
    status: number;
    durationMs: number;
}): void {
    console.log(
        JSON.stringify({
            timestamp: new Date().toISOString(),
            level: entry.status >= 500 ? "error" : "info",
            service: "soan-luat-soa-gateway",
            correlation_id: entry.correlationId,
            method: entry.method,
            path: entry.path,
            status: entry.status,
            duration_ms: entry.durationMs,
        }),
    );
}
