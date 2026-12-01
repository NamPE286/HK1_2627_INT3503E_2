import type { WorkerEnv } from "../../env";
import {
    DEMO_ADMIN_USER_ID,
    DEMO_DRAFTER_USER_ID,
    PUBLIC_DEFAULT_WORKSPACE_ID,
} from "../../seed/sample-corpus";
import {
    createUuid,
    hashPassword,
    sha256Hex,
    signJwt,
    verifyJwt,
    verifyPassword,
    type JwtClaims,
    type JwtRole,
} from "../../shared/crypto";
import {
    badRequest,
    conflict,
    forbidden,
    notFound,
    unauthorized,
    unprocessableEntity,
} from "../../shared/problem";
import {
    deleteWorkspaceMemberRecord,
    deleteWorkspaceRecord,
    findRefreshTokenByHash,
    findUserByEmail,
    findUserById,
    findWorkspaceById,
    findWorkspaceMember,
    getAdminCounts,
    insertRefreshToken,
    insertUser,
    insertWorkspace,
    listWorkspaceMemberRows,
    listWorkspacesForUser,
    revokeRefreshTokenById,
    revokeRefreshTokenFamily,
    updateWorkspaceRecord,
    updateWorkspaceSagaState,
    upsertWorkspaceMemberRecord,
    type ProvisioningState,
    type UserRow,
    type WorkspaceRow,
    type WorkspaceStatus,
} from "./identity.repository";

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

export type UserProfileDto = {
    id: string;
    email: string;
    full_name: string;
    role: JwtRole;
    is_active: boolean;
    created_at: string;
};

export type WorkspaceDto = {
    id: string;
    owner_user_id: string;
    name: string;
    description: string | null;
    domain: string | null;
    status: WorkspaceStatus;
    provisioning: Record<string, ProvisioningState>;
    is_public_default: boolean;
    created_at: string;
    updated_at: string | null;
};

export type WorkspaceAccessResult = {
    workspaceId: string;
    user: JwtClaims | null;
    memberRole: "OWNER" | "EDITOR" | "VIEWER" | "ADMIN" | "PUBLIC_READ";
};

function toUserProfile(row: UserRow): UserProfileDto {
    return {
        id: row.id,
        email: row.email,
        full_name: row.full_name,
        role: row.role,
        is_active: row.is_active === 1,
        created_at: row.created_at,
    };
}

function parseProvisioningJson(raw: string): Record<string, ProvisioningState> {
    try {
        const parsed = JSON.parse(raw) as Record<string, ProvisioningState>;

        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

export function toWorkspaceDto(row: WorkspaceRow): WorkspaceDto {
    return {
        id: row.id,
        owner_user_id: row.owner_user_id,
        name: row.name,
        description: row.description,
        domain: row.domain,
        status: row.status,
        provisioning: parseProvisioningJson(row.provisioning_json),
        is_public_default: row.is_public_default === 1,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

export function extractBearerToken(request: Request): string | null {
    const header = request.headers.get("Authorization")?.trim();

    if (!header || !header.toLowerCase().startsWith("bearer ")) {
        return null;
    }

    const token = header.slice(7).trim();

    return token.length > 0 ? token : null;
}

export async function requireAuthenticatedUser(env: WorkerEnv, request: Request): Promise<JwtClaims> {
    const token = extractBearerToken(request);

    if (!token) {
        throw unauthorized("Missing Bearer access token.");
    }

    const claims = await verifyJwt(env, token);

    if (!claims) {
        throw unauthorized("Invalid or expired JWT token.");
    }

    if (claims.type !== "access") {
        throw unauthorized("Access token required for this endpoint.");
    }

    return claims;
}

export async function optionalAuthenticatedUser(env: WorkerEnv, request: Request): Promise<JwtClaims | null> {
    const token = extractBearerToken(request);

    if (!token) {
        return null;
    }

    const claims = await verifyJwt(env, token);

    if (!claims || claims.type !== "access") {
        throw unauthorized("Invalid or expired Bearer access token.");
    }

    return claims;
}

export async function ensureDefaultBootstrap(env: WorkerEnv): Promise<void> {
    const existingWorkspace = await findWorkspaceById(env.IDENTITY_DB, PUBLIC_DEFAULT_WORKSPACE_ID);

    if (existingWorkspace) {
        return;
    }

    const now = new Date().toISOString();
    const adminPassword = env.DEMO_ADMIN_PASSWORD?.trim() || "AdminDemo@2026";
    const drafterPassword = env.DEMO_DRAFTER_PASSWORD?.trim() || "DrafterDemo@2026";

    const existingAdmin = await findUserById(env.IDENTITY_DB, DEMO_ADMIN_USER_ID);

    if (!existingAdmin) {
        await insertUser(env.IDENTITY_DB, {
            id: DEMO_ADMIN_USER_ID,
            email: "admin@soanluat.vn",
            password_hash: await hashPassword(adminPassword),
            full_name: "Quản trị hệ thống",
            role: "ADMIN",
            is_active: 1,
            created_at: now,
        });
    }

    const existingDrafter = await findUserById(env.IDENTITY_DB, DEMO_DRAFTER_USER_ID);

    if (!existingDrafter) {
        await insertUser(env.IDENTITY_DB, {
            id: DEMO_DRAFTER_USER_ID,
            email: "drafter@soanluat.vn",
            password_hash: await hashPassword(drafterPassword),
            full_name: "Nhà soạn luật mẫu",
            role: "DRAFTER",
            is_active: 1,
            created_at: now,
        });
    }

    await insertWorkspace(env.IDENTITY_DB, {
        id: PUBLIC_DEFAULT_WORKSPACE_ID,
        owner_user_id: DEMO_ADMIN_USER_ID,
        name: "Kho Pháp luật Giao thông Đường bộ (Công khai)",
        description: "Không gian đối chiếu mẫu gồm NĐ 100/2019, NĐ 123/2021, NĐ 168/2024, TT 73/2024 và Dự thảo 01/2026.",
        domain: "road-traffic-law",
        status: "READY",
        provisioning_json: JSON.stringify({
            "drafting-catalog-service": "DONE",
            "knowledge-graph-service": "DONE",
        }),
        is_public_default: 1,
        created_at: now,
    });

    await upsertWorkspaceMemberRecord(env.IDENTITY_DB, {
        workspace_id: PUBLIC_DEFAULT_WORKSPACE_ID,
        user_id: DEMO_DRAFTER_USER_ID,
        member_role: "EDITOR",
        created_at: now,
    });
}

export async function registerUser(
    env: WorkerEnv,
    input: { email: string; password: string; full_name: string },
): Promise<UserProfileDto> {
    const email = input.email.trim().toLowerCase();
    const fullName = input.full_name.trim();

    if (!email.includes("@") || email.length < 5) {
        throw badRequest("Invalid email address.", [{ field: "email", message: "Must be a valid email address" }]);
    }

    if (input.password.length < 8) {
        throw badRequest("Password is too short.", [{ field: "password", message: "Minimum 8 characters required" }]);
    }

    if (fullName.length === 0) {
        throw badRequest("full_name cannot be empty.", [{ field: "full_name", message: "Required" }]);
    }

    const existing = await findUserByEmail(env.IDENTITY_DB, email);

    if (existing) {
        throw conflict(`An account with email '${email}' already exists.`);
    }

    const now = new Date().toISOString();
    const userRow: Omit<UserRow, "updated_at"> = {
        id: createUuid(),
        email,
        password_hash: await hashPassword(input.password),
        full_name: fullName,
        role: "DRAFTER",
        is_active: 1,
        created_at: now,
    };

    await insertUser(env.IDENTITY_DB, userRow);

    return toUserProfile({ ...userRow, updated_at: null });
}

async function issueTokenPair(
    env: WorkerEnv,
    user: UserRow,
    familyId: string,
): Promise<{
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    user: UserProfileDto;
}> {
    const access = await signJwt(
        env,
        {
            sub: user.id,
            email: user.email,
            role: user.role,
            type: "access",
        },
        ACCESS_TTL_SECONDS,
    );

    const refresh = await signJwt(
        env,
        {
            sub: user.id,
            email: user.email,
            role: user.role,
            type: "refresh",
            fid: familyId,
        },
        REFRESH_TTL_SECONDS,
    );

    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_SECONDS * 1000);

    await insertRefreshToken(env.IDENTITY_DB, {
        id: refresh.claims.jti,
        user_id: user.id,
        token_hash: await sha256Hex(refresh.token),
        family_id: familyId,
        expires_at: expiresAt.toISOString(),
        created_at: now.toISOString(),
    });

    return {
        access_token: access.token,
        refresh_token: refresh.token,
        token_type: "Bearer",
        expires_in: ACCESS_TTL_SECONDS,
        user: toUserProfile(user),
    };
}

export async function loginUser(
    env: WorkerEnv,
    input: { email: string; password: string },
): Promise<{
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    user: UserProfileDto;
}> {
    await ensureDefaultBootstrap(env);

    const user = await findUserByEmail(env.IDENTITY_DB, input.email.trim());

    if (!user || user.is_active !== 1) {
        throw unauthorized("Invalid email or password.");
    }

    const validPassword = await verifyPassword(input.password, user.password_hash);

    if (!validPassword) {
        throw unauthorized("Invalid email or password.");
    }

    return issueTokenPair(env, user, createUuid());
}

export async function refreshSessionTokens(
    env: WorkerEnv,
    refreshToken: string,
): Promise<{
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    user: UserProfileDto;
}> {
    const token = refreshToken.trim();

    if (token.length === 0) {
        throw badRequest("refresh_token is required.");
    }

    const claims = await verifyJwt(env, token);

    if (!claims) {
        throw unauthorized("Invalid or expired refresh token.");
    }

    if (claims.type !== "refresh") {
        throw unprocessableEntity("Only refresh tokens are accepted at /api/v1/auth/refresh.");
    }

    const tokenHash = await sha256Hex(token);
    const stored = await findRefreshTokenByHash(env.IDENTITY_DB, tokenHash);

    if (!stored) {
        throw unauthorized("Refresh token is not recognized.");
    }

    const nowIso = new Date().toISOString();

    if (stored.revoked_at !== null) {
        await revokeRefreshTokenFamily(env.IDENTITY_DB, stored.family_id, nowIso);
        throw unauthorized("Refresh token has already been revoked; token family invalidated.");
    }

    const user = await findUserById(env.IDENTITY_DB, stored.user_id);

    if (!user || user.is_active !== 1) {
        throw unauthorized("Account is inactive or missing.");
    }

    await revokeRefreshTokenById(env.IDENTITY_DB, stored.id, nowIso);

    return issueTokenPair(env, user, stored.family_id);
}

export async function logoutSession(env: WorkerEnv, refreshToken: string): Promise<void> {
    const token = refreshToken.trim();

    if (token.length === 0) {
        throw badRequest("refresh_token is required.");
    }

    const claims = await verifyJwt(env, token);

    if (!claims) {
        throw unauthorized("Invalid or expired refresh token.");
    }

    if (claims.type !== "refresh") {
        throw unprocessableEntity("Only refresh tokens are accepted at /api/v1/auth/logout.");
    }

    const tokenHash = await sha256Hex(token);
    const stored = await findRefreshTokenByHash(env.IDENTITY_DB, tokenHash);

    if (!stored || stored.revoked_at !== null) {
        throw unauthorized("Refresh token is not recognized or already revoked.");
    }

    await revokeRefreshTokenById(env.IDENTITY_DB, stored.id, new Date().toISOString());
}

export async function getCurrentUserProfile(env: WorkerEnv, claims: JwtClaims): Promise<UserProfileDto> {
    const user = await findUserById(env.IDENTITY_DB, claims.sub);

    if (!user || user.is_active !== 1) {
        throw unauthorized("Authenticated user no longer exists.");
    }

    return toUserProfile(user);
}

export async function getAdminPlatformStats(env: WorkerEnv, claims: JwtClaims): Promise<{
    total_users: number;
    active_users: number;
    total_workspaces: number;
    generated_at: string;
}> {
    if (claims.role !== "ADMIN") {
        throw forbidden("This endpoint is restricted to ADMIN users.");
    }

    const counts = await getAdminCounts(env.IDENTITY_DB);

    return {
        total_users: counts.totalUsers,
        active_users: counts.activeUsers,
        total_workspaces: counts.totalWorkspaces,
        generated_at: new Date().toISOString(),
    };
}

export async function resolveWorkspaceAccess(
    env: WorkerEnv,
    request: Request,
    options: { requireWrite?: boolean; requireWorkspaceHeader?: boolean; explicitWorkspaceId?: string } = {},
): Promise<WorkspaceAccessResult> {
    await ensureDefaultBootstrap(env);

    const headerWorkspaceId = request.headers.get("X-Workspace-Id")?.trim();
    const explicitId = options.explicitWorkspaceId?.trim();

    if (options.requireWorkspaceHeader && !headerWorkspaceId && !explicitId) {
        throw badRequest("X-Workspace-Id header is required for this endpoint.");
    }

    const workspaceId = explicitId || headerWorkspaceId || PUBLIC_DEFAULT_WORKSPACE_ID;
    const isExplicitPrivateAttempt = Boolean(explicitId || headerWorkspaceId);

    const user =
        options.requireWrite || isExplicitPrivateAttempt
            ? await requireAuthenticatedUser(env, request)
            : await optionalAuthenticatedUser(env, request);

    const workspace = await findWorkspaceById(env.IDENTITY_DB, workspaceId);

    if (!workspace) {
        throw notFound(`Workspace '${workspaceId}' does not exist.`);
    }

    if (user?.role === "ADMIN") {
        return { workspaceId, user, memberRole: "ADMIN" };
    }

    if (!user) {
        if (workspace.is_public_default === 1 && !options.requireWrite) {
            return { workspaceId, user: null, memberRole: "PUBLIC_READ" };
        }

        throw unauthorized("Authentication is required to access this workspace.");
    }

    if (workspace.owner_user_id === user.sub) {
        if (options.requireWrite && user.role === "VIEWER") {
            throw forbidden("VIEWER accounts cannot modify workspace resources.");
        }

        return { workspaceId, user, memberRole: "OWNER" };
    }

    const membership = await findWorkspaceMember(env.IDENTITY_DB, workspaceId, user.sub);

    if (membership) {
        if (options.requireWrite && (membership.member_role === "VIEWER" || user.role === "VIEWER")) {
            throw forbidden("Write permission requires OWNER or EDITOR role in this workspace.");
        }

        return { workspaceId, user, memberRole: membership.member_role };
    }

    if (workspace.is_public_default === 1 && !options.requireWrite && !isExplicitPrivateAttempt) {
        return { workspaceId, user, memberRole: "PUBLIC_READ" };
    }

    throw forbidden("You do not have permission to access this workspace.");
}

export async function listAccessibleWorkspaces(env: WorkerEnv, claims: JwtClaims): Promise<WorkspaceDto[]> {
    await ensureDefaultBootstrap(env);
    const rows = await listWorkspacesForUser(env.IDENTITY_DB, claims.sub, claims.role === "ADMIN");

    return rows.map(toWorkspaceDto);
}

export async function createNewWorkspace(
    env: WorkerEnv,
    claims: JwtClaims,
    input: { name: string; description?: string; domain?: string; seed_sample?: boolean },
): Promise<WorkspaceDto> {
    if (claims.role === "VIEWER") {
        throw forbidden("VIEWER accounts cannot create workspaces.");
    }

    const name = input.name.trim();

    if (name.length === 0) {
        throw badRequest("Workspace name cannot be empty.", [{ field: "name", message: "Required" }]);
    }

    const now = new Date().toISOString();
    const shouldSeed = input.seed_sample === true;
    const status: WorkspaceStatus = shouldSeed ? "PROVISIONING" : "READY";
    const provisioning: Record<string, ProvisioningState> = shouldSeed
        ? {
              "drafting-catalog-service": "PENDING",
              "knowledge-graph-service": "PENDING",
          }
        : {};

    const row: Omit<WorkspaceRow, "updated_at"> = {
        id: createUuid(),
        owner_user_id: claims.sub,
        name,
        description: input.description?.trim() || null,
        domain: input.domain?.trim() || null,
        status,
        provisioning_json: JSON.stringify(provisioning),
        is_public_default: 0,
        created_at: now,
    };

    await insertWorkspace(env.IDENTITY_DB, row);

    return toWorkspaceDto({ ...row, updated_at: null });
}

export async function markWorkspaceSeedCompleted(
    env: WorkerEnv,
    workspaceId: string,
    provisioning: Record<string, ProvisioningState>,
): Promise<void> {
    const values = Object.values(provisioning);
    const nextStatus: WorkspaceStatus = values.includes("FAILED")
        ? "FAILED"
        : values.every((state) => state === "DONE")
          ? "READY"
          : "PROVISIONING";

    await updateWorkspaceSagaState(env.IDENTITY_DB, workspaceId, nextStatus, provisioning);
}

export async function getWorkspaceDetails(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
): Promise<WorkspaceDto> {
    await resolveWorkspaceAccess(env, request, { explicitWorkspaceId: workspaceId });
    const row = await findWorkspaceById(env.IDENTITY_DB, workspaceId);

    if (!row) {
        throw notFound(`Workspace '${workspaceId}' not found.`);
    }

    return toWorkspaceDto(row);
}

export async function updateWorkspaceDetails(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
    input: { name?: string; description?: string | null; domain?: string | null },
): Promise<WorkspaceDto> {
    const access = await resolveWorkspaceAccess(env, request, {
        explicitWorkspaceId: workspaceId,
        requireWrite: true,
    });

    if (access.memberRole !== "OWNER" && access.memberRole !== "ADMIN") {
        throw forbidden("Only the workspace owner or ADMIN can update workspace metadata.");
    }

    const current = await findWorkspaceById(env.IDENTITY_DB, workspaceId);

    if (!current) {
        throw notFound(`Workspace '${workspaceId}' not found.`);
    }

    const nextName = input.name !== undefined ? input.name.trim() : current.name;

    if (nextName.length === 0) {
        throw badRequest("Workspace name cannot be empty.");
    }

    const updatedAt = new Date().toISOString();
    const nextDescription = input.description !== undefined ? input.description : current.description;
    const nextDomain = input.domain !== undefined ? input.domain : current.domain;

    await updateWorkspaceRecord(env.IDENTITY_DB, workspaceId, {
        name: nextName,
        description: nextDescription,
        domain: nextDomain,
        updatedAt,
    });

    return toWorkspaceDto({
        ...current,
        name: nextName,
        description: nextDescription,
        domain: nextDomain,
        updated_at: updatedAt,
    });
}

export async function initiateWorkspaceDeletionSaga(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
): Promise<WorkspaceDto> {
    const access = await resolveWorkspaceAccess(env, request, {
        explicitWorkspaceId: workspaceId,
        requireWrite: true,
    });

    if (access.memberRole !== "OWNER" && access.memberRole !== "ADMIN") {
        throw forbidden("Only the workspace owner or ADMIN can delete a workspace.");
    }

    if (workspaceId === PUBLIC_DEFAULT_WORKSPACE_ID) {
        throw forbidden("The public default reference workspace cannot be deleted.");
    }

    const current = await findWorkspaceById(env.IDENTITY_DB, workspaceId);

    if (!current) {
        throw notFound(`Workspace '${workspaceId}' not found.`);
    }

    const deletingProvisioning: Record<string, ProvisioningState> = {
        "drafting-catalog-service": "PENDING",
        "knowledge-graph-service": "PENDING",
        "legal-analysis-service": "PENDING",
    };

    await updateWorkspaceSagaState(env.IDENTITY_DB, workspaceId, "DELETING", deletingProvisioning);

    return toWorkspaceDto({
        ...current,
        status: "DELETING",
        provisioning_json: JSON.stringify(deletingProvisioning),
        updated_at: new Date().toISOString(),
    });
}

export async function finalizeWorkspaceDeletion(env: WorkerEnv, workspaceId: string): Promise<void> {
    await deleteWorkspaceRecord(env.IDENTITY_DB, workspaceId);
}

export async function listMembersOfWorkspace(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
): Promise<{ data: Array<{ workspace_id: string; user_id: string; member_role: string }> }> {
    await resolveWorkspaceAccess(env, request, { explicitWorkspaceId: workspaceId });
    const rows = await listWorkspaceMemberRows(env.IDENTITY_DB, workspaceId);

    return {
        data: rows.map((row) => ({
            workspace_id: row.workspace_id,
            user_id: row.user_id,
            member_role: row.member_role,
        })),
    };
}

export async function upsertMemberInWorkspace(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
    targetUserId: string,
    memberRole: "OWNER" | "EDITOR" | "VIEWER",
): Promise<{ created: boolean; member: { workspace_id: string; user_id: string; member_role: string } }> {
    const access = await resolveWorkspaceAccess(env, request, {
        explicitWorkspaceId: workspaceId,
        requireWrite: true,
    });

    if (access.memberRole !== "OWNER" && access.memberRole !== "ADMIN") {
        throw forbidden("Only workspace owner or ADMIN can manage members.");
    }

    const targetUser = await findUserById(env.IDENTITY_DB, targetUserId);

    if (!targetUser) {
        throw notFound(`User '${targetUserId}' not found.`);
    }

    const created = await upsertWorkspaceMemberRecord(env.IDENTITY_DB, {
        workspace_id: workspaceId,
        user_id: targetUserId,
        member_role: memberRole,
        created_at: new Date().toISOString(),
    });

    return {
        created,
        member: {
            workspace_id: workspaceId,
            user_id: targetUserId,
            member_role: memberRole,
        },
    };
}

export async function removeMemberFromWorkspace(
    env: WorkerEnv,
    request: Request,
    workspaceId: string,
    targetUserId: string,
): Promise<void> {
    const access = await resolveWorkspaceAccess(env, request, {
        explicitWorkspaceId: workspaceId,
        requireWrite: true,
    });

    if (access.memberRole !== "OWNER" && access.memberRole !== "ADMIN") {
        throw forbidden("Only workspace owner or ADMIN can remove members.");
    }

    const removed = await deleteWorkspaceMemberRecord(env.IDENTITY_DB, workspaceId, targetUserId);

    if (!removed) {
        throw notFound(`User '${targetUserId}' is not a member of workspace '${workspaceId}'.`);
    }
}
