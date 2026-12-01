import type { WorkerEnv } from "../env";

export type JwtRole = "ADMIN" | "DRAFTER" | "VIEWER";

export type JwtClaims = {
    iss: string;
    sub: string;
    email: string;
    role: JwtRole;
    type: "access" | "refresh";
    jti: string;
    fid?: string;
    iat: number;
    exp: number;
};

export type PublicJwk = {
    kty: string;
    kid: string;
    use: string;
    alg: string;
    n: string;
    e: string;
};

type SigningKeyMaterial = {
    kid: string;
    privateKey: CryptoKey;
    publicKey: CryptoKey;
    publicJwk: PublicJwk;
};

const JWT_ISSUER = "soanluat-identity-service";
const PBKDF2_ITERATIONS = 100_000;
const keyCache = new Map<string, Promise<SigningKeyMaterial>>();

function toBase64Url(bytes: Uint8Array): string {
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
}

export function createUuid(): string {
    return crypto.randomUUID();
}

export async function sha256Hex(input: string): Promise<string> {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", data);
    const bytes = new Uint8Array(digest);

    return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

export async function hmacSha256Base64Url(secret: string, message: string): Promise<string> {
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
    );
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));

    return toBase64Url(new Uint8Array(signature));
}

export async function hashPassword(password: string): Promise<string> {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);

    const keyMaterial = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"],
    );

    const derived = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt,
            iterations: PBKDF2_ITERATIONS,
            hash: "SHA-256",
        },
        keyMaterial,
        256,
    );

    return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split("$");

    if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") {
        return false;
    }

    const iterations = Number(parts[1]);

    if (!Number.isInteger(iterations) || iterations < 10_000) {
        return false;
    }

    const salt = fromBase64Url(parts[2]);
    const expected = fromBase64Url(parts[3]);

    const keyMaterial = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"],
    );

    const derivedBuffer = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt,
            iterations,
            hash: "SHA-256",
        },
        keyMaterial,
        expected.length * 8,
    );

    const actual = new Uint8Array(derivedBuffer);

    if (actual.length !== expected.length) {
        return false;
    }

    let diff = 0;

    for (let i = 0; i < actual.length; i += 1) {
        diff |= actual[i] ^ expected[i];
    }

    return diff === 0;
}

async function loadSigningKey(env: WorkerEnv): Promise<SigningKeyMaterial> {
    const cacheKey = env.JWT_PRIVATE_JWK?.trim() || "__ephemeral_dev_rs256__";
    const cached = keyCache.get(cacheKey);

    if (cached) {
        return cached;
    }

    const promise = buildSigningKey(env.JWT_PRIVATE_JWK?.trim());
    keyCache.set(cacheKey, promise);

    return promise;
}

async function buildSigningKey(privateJwkRaw?: string): Promise<SigningKeyMaterial> {
    if (privateJwkRaw) {
        const parsed = JSON.parse(privateJwkRaw) as JsonWebKey & { kid?: string };
        const kid = parsed.kid || "soanluat-rs256-v1";
        const privateKey = await crypto.subtle.importKey(
            "jwk",
            parsed,
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            true,
            ["sign"],
        );
        const publicJwkInput: JsonWebKey = {
            kty: parsed.kty,
            n: parsed.n,
            e: parsed.e,
            alg: "RS256",
            use: "sig",
            ext: true,
        };
        const publicKey = await crypto.subtle.importKey(
            "jwk",
            publicJwkInput,
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            true,
            ["verify"],
        );

        return {
            kid,
            privateKey,
            publicKey,
            publicJwk: {
                kty: "RSA",
                kid,
                use: "sig",
                alg: "RS256",
                n: parsed.n ?? "",
                e: parsed.e ?? "",
            },
        };
    }

    const generated = await crypto.subtle.generateKey(
        {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
    );

    const exportedPublic = await crypto.subtle.exportKey("jwk", generated.publicKey);
    const kid = "soanluat-rs256-local-1";

    return {
        kid,
        privateKey: generated.privateKey,
        publicKey: generated.publicKey,
        publicJwk: {
            kty: "RSA",
            kid,
            use: "sig",
            alg: "RS256",
            n: exportedPublic.n ?? "",
            e: exportedPublic.e ?? "",
        },
    };
}

export async function getPublicJwks(env: WorkerEnv): Promise<{ keys: PublicJwk[] }> {
    const key = await loadSigningKey(env);

    return { keys: [key.publicJwk] };
}

export async function signJwt(
    env: WorkerEnv,
    payload: Omit<JwtClaims, "iss" | "iat" | "exp" | "jti">,
    ttlSeconds: number,
): Promise<{ token: string; claims: JwtClaims }> {
    const key = await loadSigningKey(env);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const claims: JwtClaims = {
        ...payload,
        iss: JWT_ISSUER,
        jti: createUuid(),
        iat: nowSeconds,
        exp: nowSeconds + ttlSeconds,
    };

    const headerPart = toBase64Url(
        new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.kid })),
    );
    const payloadPart = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
    const signingInput = `${headerPart}.${payloadPart}`;

    const signatureBuffer = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        key.privateKey,
        new TextEncoder().encode(signingInput),
    );
    const signaturePart = toBase64Url(new Uint8Array(signatureBuffer));

    return {
        token: `${signingInput}.${signaturePart}`,
        claims,
    };
}

export async function verifyJwt(env: WorkerEnv, token: string): Promise<JwtClaims | null> {
    const segments = token.split(".");

    if (segments.length !== 3) {
        return null;
    }

    const [headerPart, payloadPart, signaturePart] = segments;

    try {
        const key = await loadSigningKey(env);
        const signingInput = `${headerPart}.${payloadPart}`;
        const signatureBytes = fromBase64Url(signaturePart);

        const valid = await crypto.subtle.verify(
            "RSASSA-PKCS1-v1_5",
            key.publicKey,
            signatureBytes,
            new TextEncoder().encode(signingInput),
        );

        if (!valid) {
            return null;
        }

        const decodedPayload = new TextDecoder().decode(fromBase64Url(payloadPart));
        const claims = JSON.parse(decodedPayload) as JwtClaims;
        const nowSeconds = Math.floor(Date.now() / 1000);

        if (claims.iss !== JWT_ISSUER || typeof claims.exp !== "number" || claims.exp <= nowSeconds) {
            return null;
        }

        if (claims.type !== "access" && claims.type !== "refresh") {
            return null;
        }

        return claims;
    } catch {
        return null;
    }
}
