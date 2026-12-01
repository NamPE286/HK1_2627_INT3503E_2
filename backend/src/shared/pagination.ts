import { hmacSha256Base64Url } from "./crypto";
import { badRequest } from "./problem";

export type PaginationStrategy = "cursor" | "offset";

export type PaginationMeta = {
    strategy: PaginationStrategy;
    limit: number;
    has_more: boolean;
    next_cursor: string | null;
    offset: number | null;
    total_items: number | null;
    total_pages: number | null;
};

export type PaginationLinks = {
    self: string;
    next: string | null;
    prev: string | null;
};

export type PaginatedResult<T> = {
    data: T[];
    pagination: PaginationMeta;
    links: PaginationLinks;
};

export type PaginationQueryOptions<T extends Record<string, unknown>> = {
    items: readonly T[];
    requestUrl: string;
    secret: string;
    allowedSortFields: readonly string[];
    allowedSelectFields: readonly string[];
    defaultSort: string;
    filterContext: Record<string, string | null>;
    query: {
        strategy?: string;
        limit?: string;
        cursor?: string;
        offset?: string;
        sort?: string;
        fields?: string;
    };
};

type CursorPayload = {
    last_id: string;
    context: Record<string, string | null>;
};

function encodeBase64UrlJson(value: unknown): string {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64UrlJson(encoded: string): unknown {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return JSON.parse(new TextDecoder().decode(bytes));
}

async function signCursor(payload: CursorPayload, secret: string): Promise<string> {
    const body = encodeBase64UrlJson(payload);
    const sig = await hmacSha256Base64Url(secret, body);

    return `${body}.${sig}`;
}

async function verifyCursor(token: string, secret: string): Promise<CursorPayload> {
    const parts = token.split(".");

    if (parts.length !== 2) {
        throw badRequest("Invalid cursor format.");
    }

    const [body, sig] = parts;
    const expectedSig = await hmacSha256Base64Url(secret, body);

    if (sig !== expectedSig) {
        throw badRequest("Invalid or tampered cursor signature.");
    }

    try {
        const parsed = decodeBase64UrlJson(body) as CursorPayload;

        if (!parsed || typeof parsed.last_id !== "string" || typeof parsed.context !== "object") {
            throw badRequest("Invalid cursor payload.");
        }

        return parsed;
    } catch {
        throw badRequest("Malformed cursor payload.");
    }
}

function buildLink(baseUrl: URL, overrides: Record<string, string | null>): string {
    const copy = new URL(baseUrl.toString());

    for (const [key, value] of Object.entries(overrides)) {
        if (value === null) {
            copy.searchParams.delete(key);
        } else {
            copy.searchParams.set(key, value);
        }
    }

    return `${copy.pathname}${copy.search}`;
}

function compareValues(left: unknown, right: unknown): number {
    if (left === right) {
        return 0;
    }

    if (left === null || left === undefined) {
        return 1;
    }

    if (right === null || right === undefined) {
        return -1;
    }

    if (typeof left === "number" && typeof right === "number") {
        return left - right;
    }

    return String(left).localeCompare(String(right));
}

export async function paginateCollection<T extends Record<string, unknown>>(
    options: PaginationQueryOptions<T>,
): Promise<PaginatedResult<Record<string, unknown>>> {
    const strategyRaw = options.query.strategy ?? "cursor";

    if (strategyRaw !== "cursor" && strategyRaw !== "offset") {
        throw badRequest("strategy must be either 'cursor' or 'offset'.");
    }

    const limitRaw = options.query.limit !== undefined ? Number(options.query.limit) : 20;

    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
        throw badRequest("limit must be an integer between 1 and 100.");
    }

    const sortRaw = (options.query.sort ?? options.defaultSort).trim();
    const sortSpecs = sortRaw
        .split(",")
        .map((field) => field.trim())
        .filter((field) => field.length > 0);

    for (const spec of sortSpecs) {
        const fieldName = spec.startsWith("-") ? spec.slice(1) : spec;

        if (!options.allowedSortFields.includes(fieldName)) {
            throw badRequest(`Unknown sort field '${fieldName}'.`);
        }
    }

    if (!sortSpecs.some((spec) => spec.replace(/^-/, "") === "id")) {
        sortSpecs.push("id");
    }

    let selectedFields: string[] | null = null;

    if (options.query.fields !== undefined) {
        selectedFields = options.query.fields
            .split(",")
            .map((field) => field.trim())
            .filter((field) => field.length > 0);

        if (selectedFields.length === 0) {
            throw badRequest("fields parameter cannot be empty.");
        }

        for (const field of selectedFields) {
            if (!options.allowedSelectFields.includes(field)) {
                throw badRequest(`Unknown sparse field '${field}'.`);
            }
        }

        if (!selectedFields.includes("id") && options.allowedSelectFields.includes("id")) {
            selectedFields.unshift("id");
        }
    }

    const sorted = [...options.items].sort((left, right) => {
        for (const spec of sortSpecs) {
            const desc = spec.startsWith("-");
            const field = desc ? spec.slice(1) : spec;
            const cmp = compareValues(left[field], right[field]);

            if (cmp !== 0) {
                return desc ? -cmp : cmp;
            }
        }

        return 0;
    });

    const url = new URL(options.requestUrl);
    const context: Record<string, string | null> = {
        ...options.filterContext,
        sort: sortSpecs.join(","),
    };

    let pageItems: T[] = [];
    let hasMore = false;
    let nextCursor: string | null = null;
    let offsetValue: number | null = null;
    let totalItems: number | null = null;
    let totalPages: number | null = null;
    let nextLink: string | null = null;
    let prevLink: string | null = null;

    if (strategyRaw === "cursor") {
        let startIndex = 0;

        if (options.query.cursor) {
            const decoded = await verifyCursor(options.query.cursor, options.secret);

            if (JSON.stringify(decoded.context) !== JSON.stringify(context)) {
                throw badRequest("Cursor does not match active filters or sort order.");
            }

            const foundIndex = sorted.findIndex((item) => String(item.id) === decoded.last_id);

            if (foundIndex === -1) {
                throw badRequest("Cursor references an item that is no longer available.");
            }

            startIndex = foundIndex + 1;
        }

        const remaining = sorted.slice(startIndex);
        pageItems = remaining.slice(0, limitRaw);
        hasMore = remaining.length > limitRaw;

        if (hasMore && pageItems.length > 0) {
            const lastItem = pageItems[pageItems.length - 1];
            nextCursor = await signCursor(
                {
                    last_id: String(lastItem.id),
                    context,
                },
                options.secret,
            );
            nextLink = buildLink(url, {
                strategy: "cursor",
                limit: String(limitRaw),
                cursor: nextCursor,
                offset: null,
            });
        }
    } else {
        const parsedOffset = options.query.offset !== undefined ? Number(options.query.offset) : 0;

        if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
            throw badRequest("offset must be a non-negative integer.");
        }

        offsetValue = parsedOffset;
        totalItems = sorted.length;
        totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limitRaw);
        pageItems = sorted.slice(parsedOffset, parsedOffset + limitRaw);
        hasMore = parsedOffset + limitRaw < totalItems;

        if (hasMore) {
            nextLink = buildLink(url, {
                strategy: "offset",
                limit: String(limitRaw),
                offset: String(parsedOffset + limitRaw),
                cursor: null,
            });
        }

        if (parsedOffset > 0) {
            prevLink = buildLink(url, {
                strategy: "offset",
                limit: String(limitRaw),
                offset: String(Math.max(0, parsedOffset - limitRaw)),
                cursor: null,
            });
        }
    }

    const projectedData: Record<string, unknown>[] = selectedFields
        ? pageItems.map((item) => {
              const projected: Record<string, unknown> = {};

              for (const field of selectedFields!) {
                  projected[field] = item[field];
              }

              return projected;
          })
        : pageItems;

    return {
        data: projectedData,
        pagination: {
            strategy: strategyRaw,
            limit: limitRaw,
            has_more: hasMore,
            next_cursor: nextCursor,
            offset: offsetValue,
            total_items: totalItems,
            total_pages: totalPages,
        },
        links: {
            self: `${url.pathname}${url.search}`,
            next: nextLink,
            prev: prevLink,
        },
    };
}
