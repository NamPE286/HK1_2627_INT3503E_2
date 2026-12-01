import { Database } from "bun:sqlite";
import type { D1Database, D1PreparedStatement, D1Response, D1Result } from "@cloudflare/workers-types";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkerEnv } from "../src/env";

function createInMemoryD1(migrationFolderName: string): D1Database {
    const sqlite = new Database(":memory:");
    sqlite.run("PRAGMA foreign_keys = ON");

    const migrationsDir = join(import.meta.dir, "..", "migrations", migrationFolderName);
    const files = readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();

    for (const file of files) {
        const sql = readFileSync(join(migrationsDir, file), "utf8");
        const statements = sql.split(";");

        for (const raw of statements) {
            const trimmed = raw.trim();

            if (trimmed.length > 0) {
                sqlite.run(trimmed);
            }
        }
    }

    function createPreparedStatement(query: string, params: unknown[] = []): D1PreparedStatement {
        const stmt = {
            bind(...values: unknown[]) {
                return createPreparedStatement(query, values);
            },
            async first<T = unknown>(colName?: string): Promise<T | null> {
                const prepared = sqlite.query(query);
                const row = prepared.get(...(params as Parameters<typeof prepared.get>)) as Record<string, unknown> | null;

                if (!row) {
                    return null;
                }

                if (colName) {
                    return (row[colName] as T) ?? null;
                }

                return row as T;
            },
            async all<T = unknown>(): Promise<D1Result<T>> {
                const prepared = sqlite.query(query);
                const results = prepared.all(...(params as Parameters<typeof prepared.all>)) as T[];

                return {
                    results,
                    success: true,
                    meta: { duration: 0 },
                } as unknown as D1Result<T>;
            },
            async run(): Promise<D1Response> {
                const prepared = sqlite.query(query);
                const info = prepared.run(...(params as Parameters<typeof prepared.run>));

                return {
                    success: true,
                    meta: {
                        changes: info.changes,
                        last_row_id: info.lastInsertRowid,
                        duration: 0,
                    },
                } as unknown as D1Response;
            },
        };

        return stmt as unknown as D1PreparedStatement;
    }

    return {
        prepare(query: string) {
            return createPreparedStatement(query);
        },
        async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
            const results: D1Result<T>[] = [];

            for (const stmt of statements) {
                results.push((await stmt.all()) as D1Result<T>);
            }

            return results;
        },
        async exec(query: string) {
            sqlite.run(query);

            return { count: 1, duration: 0 };
        },
        async dump() {
            return new ArrayBuffer(0);
        },
    } as unknown as D1Database;
}

export function createTestWorkerEnv(): WorkerEnv {
    return {
        IDENTITY_DB: createInMemoryD1("identity"),
        DRAFTING_DB: createInMemoryD1("drafting"),
        GRAPH_DB: createInMemoryD1("graph"),
        ANALYSIS_DB: createInMemoryD1("analysis"),
        CURSOR_HMAC_SECRET: "test-only-cursor-hmac-secret-32-chars",
        DEMO_ADMIN_PASSWORD: "AdminTestPassword@2026",
        DEMO_DRAFTER_PASSWORD: "DrafterTestPassword@2026",
    };
}
