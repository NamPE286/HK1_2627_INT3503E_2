export type ValidationIssue = {
    field: string;
    message: string;
};

export type ProblemDetails = {
    type: string;
    title: string;
    status: number;
    detail: string;
    instance: string;
    correlation_id: string;
    errors?: ValidationIssue[];
};

const PROBLEM_BASE_URI = "https://api.soanluat.local/problems";

export class ProblemError extends Error {
    public readonly status: number;
    public readonly typeSlug: string;
    public readonly title: string;
    public readonly detail: string;
    public readonly errors?: ValidationIssue[];
    public readonly headers?: Record<string, string>;

    public constructor(options: {
        status: number;
        typeSlug: string;
        title: string;
        detail: string;
        errors?: ValidationIssue[];
        headers?: Record<string, string>;
    }) {
        super(options.detail);
        this.name = "ProblemError";
        this.status = options.status;
        this.typeSlug = options.typeSlug;
        this.title = options.title;
        this.detail = options.detail;
        this.errors = options.errors;
        this.headers = options.headers;
    }
}

export function createProblemDetails(options: {
    status: number;
    typeSlug: string;
    title: string;
    detail: string;
    instance: string;
    correlationId: string;
    errors?: ValidationIssue[];
}): ProblemDetails {
    const problem: ProblemDetails = {
        type: `${PROBLEM_BASE_URI}/${options.typeSlug}`,
        title: options.title,
        status: options.status,
        detail: options.detail,
        instance: options.instance,
        correlation_id: options.correlationId,
    };

    if (options.errors && options.errors.length > 0) {
        problem.errors = options.errors;
    }

    return problem;
}

export function createProblemResponse(problem: ProblemDetails, extraHeaders?: Record<string, string>): Response {
    const headers = new Headers({
        "Content-Type": "application/problem+json; charset=utf-8",
        "X-Correlation-Id": problem.correlation_id,
    });

    if (extraHeaders) {
        for (const [key, value] of Object.entries(extraHeaders)) {
            headers.set(key, value);
        }
    }

    return new Response(JSON.stringify(problem), {
        status: problem.status,
        headers,
    });
}

export function badRequest(detail: string, errors?: ValidationIssue[]): ProblemError {
    return new ProblemError({
        status: 400,
        typeSlug: "validation-error",
        title: "Bad Request",
        detail,
        errors,
    });
}

export function unauthorized(detail: string): ProblemError {
    return new ProblemError({
        status: 401,
        typeSlug: "unauthorized",
        title: "Unauthorized",
        detail,
    });
}

export function forbidden(detail: string): ProblemError {
    return new ProblemError({
        status: 403,
        typeSlug: "forbidden",
        title: "Forbidden",
        detail,
    });
}

export function notFound(detail: string): ProblemError {
    return new ProblemError({
        status: 404,
        typeSlug: "not-found",
        title: "Not Found",
        detail,
    });
}

export function conflict(detail: string): ProblemError {
    return new ProblemError({
        status: 409,
        typeSlug: "conflict",
        title: "Conflict",
        detail,
    });
}

export function preconditionFailed(detail: string): ProblemError {
    return new ProblemError({
        status: 412,
        typeSlug: "precondition-failed",
        title: "Precondition Failed",
        detail,
    });
}

export function unprocessableEntity(
    detail: string,
    errors?: ValidationIssue[],
    typeSlug = "unprocessable-entity",
): ProblemError {
    return new ProblemError({
        status: 422,
        typeSlug,
        title: "Unprocessable Entity",
        detail,
        errors,
    });
}

export function unknownReference(detail: string): ProblemError {
    return unprocessableEntity(detail, undefined, "unknown-reference");
}

export function inconsistentSanction(detail: string, errors?: ValidationIssue[]): ProblemError {
    return unprocessableEntity(detail, errors, "inconsistent-sanction");
}

export function serviceUnavailable(detail: string, retryAfterSeconds = 15): ProblemError {
    return new ProblemError({
        status: 503,
        typeSlug: "service-unavailable",
        title: "Service Unavailable",
        detail,
        headers: {
            "Retry-After": String(retryAfterSeconds),
        },
    });
}
