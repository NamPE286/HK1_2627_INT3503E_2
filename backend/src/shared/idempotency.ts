import type { D1Database } from "@cloudflare/workers-types";
import { sha256Hex } from "./crypto";
import { badRequest, conflict } from "./problem";

type StoredIdempotencyRow = {
    request_hash: string;
    response_status: number;
    response_location: string | null;
    response_body: string;
    expires_at: string;
};

export type IdempotencyReplay = {
    status: number;
    location: string | null;
    body: unknown;
};

export function readIdempotencyKey(request: Request): string | null {
    const raw = request.headers.get("Idempotency-Key")?.trim();

    if (!raw) {
        return null;
    }

    if (raw.length < 8 || raw.length > 128) {
        throw badRequest("Idempotency-Key must be between 8 and 128 characters.");
    }

    return raw;
}

export async function checkIdempotency(
    db: D1Database,
    options: {
        userId: string;
        route: string;
        idempotencyKey: string;
        payload: unknown;
    },
): Promise<IdempotencyReplay | null> {
    const keyHash = await sha256Hex(`${options.userId}:${options.route}:${options.idempotencyKey}`);
    const requestHash = await sha256Hex(JSON.stringify(options.payload ?? {}));

    const existing = await db
        .prepare(
            `SELECT request_hash, response_status, response_location, response_body, expires_at
             FROM idempotency_keys
             WHERE key_hash = ?`,
        )
        .bind(keyHash)
        .first<StoredIdempotencyRow>();

    if (!existing) {
        return null;
    }

    if (Date.parse(existing.expires_at) <= Date.now()) {
        await db.prepare("DELETE FROM idempotency_keys WHERE key_hash = ?").bind(keyHash).run();

        return null;
    }

    if (existing.request_hash !== requestHash) {
        throw conflict("Idempotency-Key was already used with a different request payload.");
    }

    return {
        status: existing.response_status,
        location: existing.response_location,
        body: JSON.parse(existing.response_body),
    };
}

export async function saveIdempotency(
    db: D1Database,
    options: {
        userId: string;
        route: string;
        idempotencyKey: string;
        payload: unknown;
        status: number;
        location: string | null;
        body: unknown;
    },
): Promise<void> {
    const keyHash = await sha256Hex(`${options.userId}:${options.route}:${options.idempotencyKey}`);
    const requestHash = await sha256Hex(JSON.stringify(options.payload ?? {}));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    await db
        .prepare(
            `INSERT OR REPLACE INTO idempotency_keys
             (key_hash, user_id, route, request_hash, response_status, response_location, response_body, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            keyHash,
            options.userId,
            options.route,
            requestHash,
            options.status,
            options.location,
            JSON.stringify(options.body),
            expiresAt.toISOString(),
            now.toISOString(),
        )
        .run();
}
