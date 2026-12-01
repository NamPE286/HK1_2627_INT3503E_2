import type { D1Database } from "@cloudflare/workers-types";
import type { JwtRole } from "../../shared/crypto";

export type WorkspaceStatus = "PROVISIONING" | "READY" | "DELETING" | "FAILED";
export type ProvisioningState = "PENDING" | "DONE" | "FAILED";

export type UserRow = {
    id: string;
    email: string;
    password_hash: string;
    full_name: string;
    role: JwtRole;
    is_active: number;
    created_at: string;
    updated_at: string | null;
};

export type RefreshTokenRow = {
    id: string;
    user_id: string;
    token_hash: string;
    family_id: string;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
};

export type WorkspaceRow = {
    id: string;
    owner_user_id: string;
    name: string;
    description: string | null;
    domain: string | null;
    status: WorkspaceStatus;
    provisioning_json: string;
    is_public_default: number;
    created_at: string;
    updated_at: string | null;
};

export type WorkspaceMemberRow = {
    workspace_id: string;
    user_id: string;
    member_role: "OWNER" | "EDITOR" | "VIEWER";
    created_at: string;
};

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
    return db
        .prepare("SELECT * FROM users WHERE lower(email) = lower(?)")
        .bind(email)
        .first<UserRow>();
}

export async function findUserById(db: D1Database, userId: string): Promise<UserRow | null> {
    return db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first<UserRow>();
}

export async function insertUser(db: D1Database, user: Omit<UserRow, "updated_at">): Promise<void> {
    await db
        .prepare(
            `INSERT INTO users (id, email, password_hash, full_name, role, is_active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            user.id,
            user.email.toLowerCase(),
            user.password_hash,
            user.full_name,
            user.role,
            user.is_active,
            user.created_at,
        )
        .run();
}

export async function insertRefreshToken(db: D1Database, row: Omit<RefreshTokenRow, "revoked_at">): Promise<void> {
    await db
        .prepare(
            `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(row.id, row.user_id, row.token_hash, row.family_id, row.expires_at, row.created_at)
        .run();
}

export async function findRefreshTokenByHash(db: D1Database, tokenHash: string): Promise<RefreshTokenRow | null> {
    return db
        .prepare("SELECT * FROM refresh_tokens WHERE token_hash = ?")
        .bind(tokenHash)
        .first<RefreshTokenRow>();
}

export async function revokeRefreshTokenById(db: D1Database, id: string, revokedAt: string): Promise<void> {
    await db
        .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .bind(revokedAt, id)
        .run();
}

export async function revokeRefreshTokenFamily(db: D1Database, familyId: string, revokedAt: string): Promise<void> {
    await db
        .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL")
        .bind(revokedAt, familyId)
        .run();
}

export async function getAdminCounts(db: D1Database): Promise<{
    totalUsers: number;
    activeUsers: number;
    totalWorkspaces: number;
}> {
    const [users, active, workspaces] = await Promise.all([
        db.prepare("SELECT COUNT(*) AS count FROM users").first<{ count: number }>(),
        db.prepare("SELECT COUNT(*) AS count FROM users WHERE is_active = 1").first<{ count: number }>(),
        db.prepare("SELECT COUNT(*) AS count FROM workspaces").first<{ count: number }>(),
    ]);

    return {
        totalUsers: Number(users?.count ?? 0),
        activeUsers: Number(active?.count ?? 0),
        totalWorkspaces: Number(workspaces?.count ?? 0),
    };
}

export async function listWorkspacesForUser(
    db: D1Database,
    userId: string,
    isAdmin: boolean,
): Promise<WorkspaceRow[]> {
    if (isAdmin) {
        const res = await db
            .prepare("SELECT * FROM workspaces ORDER BY created_at DESC, id ASC")
            .all<WorkspaceRow>();

        return res.results;
    }

    const res = await db
        .prepare(
            `SELECT DISTINCT w.*
             FROM workspaces w
             LEFT JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ?
             WHERE w.owner_user_id = ? OR m.user_id = ? OR w.is_public_default = 1
             ORDER BY w.created_at DESC, w.id ASC`,
        )
        .bind(userId, userId, userId)
        .all<WorkspaceRow>();

    return res.results;
}

export async function findWorkspaceById(db: D1Database, workspaceId: string): Promise<WorkspaceRow | null> {
    return db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(workspaceId).first<WorkspaceRow>();
}

export async function insertWorkspace(
    db: D1Database,
    workspace: Omit<WorkspaceRow, "updated_at">,
): Promise<void> {
    await db
        .prepare(
            `INSERT INTO workspaces (id, owner_user_id, name, description, domain, status, provisioning_json, is_public_default, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            workspace.id,
            workspace.owner_user_id,
            workspace.name,
            workspace.description,
            workspace.domain,
            workspace.status,
            workspace.provisioning_json,
            workspace.is_public_default,
            workspace.created_at,
        )
        .run();
}

export async function updateWorkspaceRecord(
    db: D1Database,
    workspaceId: string,
    updates: { name: string; description: string | null; domain: string | null; updatedAt: string },
): Promise<void> {
    await db
        .prepare(
            `UPDATE workspaces
             SET name = ?, description = ?, domain = ?, updated_at = ?
             WHERE id = ?`,
        )
        .bind(updates.name, updates.description, updates.domain, updates.updatedAt, workspaceId)
        .run();
}

export async function updateWorkspaceSagaState(
    db: D1Database,
    workspaceId: string,
    status: WorkspaceStatus,
    provisioning: Record<string, ProvisioningState>,
): Promise<void> {
    await db
        .prepare(
            `UPDATE workspaces
             SET status = ?, provisioning_json = ?, updated_at = ?
             WHERE id = ?`,
        )
        .bind(status, JSON.stringify(provisioning), new Date().toISOString(), workspaceId)
        .run();
}

export async function deleteWorkspaceRecord(db: D1Database, workspaceId: string): Promise<void> {
    await db.prepare("DELETE FROM workspaces WHERE id = ?").bind(workspaceId).run();
}

export async function findWorkspaceMember(
    db: D1Database,
    workspaceId: string,
    userId: string,
): Promise<WorkspaceMemberRow | null> {
    return db
        .prepare("SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?")
        .bind(workspaceId, userId)
        .first<WorkspaceMemberRow>();
}

export async function listWorkspaceMemberRows(
    db: D1Database,
    workspaceId: string,
): Promise<WorkspaceMemberRow[]> {
    const res = await db
        .prepare("SELECT * FROM workspace_members WHERE workspace_id = ? ORDER BY created_at ASC")
        .bind(workspaceId)
        .all<WorkspaceMemberRow>();

    return res.results;
}

export async function upsertWorkspaceMemberRecord(
    db: D1Database,
    row: WorkspaceMemberRow,
): Promise<boolean> {
    const existing = await findWorkspaceMember(db, row.workspace_id, row.user_id);

    if (existing) {
        await db
            .prepare("UPDATE workspace_members SET member_role = ? WHERE workspace_id = ? AND user_id = ?")
            .bind(row.member_role, row.workspace_id, row.user_id)
            .run();

        return false;
    }

    await db
        .prepare(
            `INSERT INTO workspace_members (workspace_id, user_id, member_role, created_at)
             VALUES (?, ?, ?, ?)`,
        )
        .bind(row.workspace_id, row.user_id, row.member_role, row.created_at)
        .run();

    return true;
}

export async function deleteWorkspaceMemberRecord(
    db: D1Database,
    workspaceId: string,
    userId: string,
): Promise<boolean> {
    const result = await db
        .prepare("DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?")
        .bind(workspaceId, userId)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}
