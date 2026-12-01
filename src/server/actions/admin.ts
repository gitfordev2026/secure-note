"use server";

import { requireAdmin } from "@/server/auth";
import { createDb } from "@/db/connection";
import { users, notes, authSessions, auditLogs } from "@/db/schema";
import { eq, desc, and, or, ilike, count, sql } from "drizzle-orm";
import { userRoleSchema, userStatusSchema } from "@/validations";
import type { PaginationMeta } from "@/types";
import { buildSearchPattern } from "@/lib/utils";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  status: "active" | "disabled";
  noteCount: number;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
}

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

type UserRow = typeof users.$inferSelect;
type NoteCountRow = { userId: string; count: number };
type CountRow = { count: number };

/** Get paginated list of users with note counts. */
export async function getAdminUsersAction({
  page = 1,
  pageSize = 20,
  search,
}: {
  page?: number;
  pageSize?: number;
  search?: string;
}) {
  await requireAdmin();
  const db = createDb(getDbEnv());

  const offset = (page - 1) * pageSize;
  const conditions: ReturnType<typeof and>[] = [];
  if (search) {
    const pattern = buildSearchPattern(search);
    conditions.push(or(ilike(users.name, pattern), ilike(users.email, pattern)));
  }
  const allConditions = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totalRes] = await Promise.all([
    db
      .select()
      .from(users)
      .where(allConditions)
      .orderBy(desc(users.createdAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: count() }).from(users).where(allConditions),
  ]);

  // Get note counts per user
  const noteCounts = await db
    .select({ userId: notes.userId, count: count() })
    .from(notes)
    .groupBy(notes.userId);
  const noteCountMap = Object.fromEntries(
    noteCounts.map((r: NoteCountRow) => [r.userId, Number(r.count)]),
  );

  const total = Number(totalRes[0]?.count ?? 0);

  return {
    users: rows.map((r: UserRow) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      status: r.status,
      noteCount: noteCountMap[r.id] ?? 0,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      lastLoginAt: r.lastLoginAt ? new Date(r.lastLoginAt) : null,
    })),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } as PaginationMeta,
  };
}

/** Get a single admin user detail. */
export async function getAdminUserAction(id: string) {
  await requireAdmin();
  const db = createDb(getDbEnv());

  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!user) return { error: "User not found" };

  const noteCount = await db
    .select({ count: count() })
    .from(notes)
    .where(eq(notes.userId, id));

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      noteCount: Number(noteCount[0]?.count ?? 0),
      createdAt: new Date(user.createdAt),
      updatedAt: new Date(user.updatedAt),
      lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt) : null,
    },
  };
}

/** Update user role. */
export async function updateUserRoleAction(id: string, role: "user" | "admin") {
  await requireAdmin();
  const parsed = userRoleSchema.safeParse({ role });
  if (!parsed.success) return { error: "Invalid role" };

  const db = createDb(getDbEnv());

  await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, id));
  return { success: true };
}

/** Update user status (activate/deactivate). */
export async function updateUserStatusAction(id: string, status: "active" | "disabled") {
  await requireAdmin();
  const parsed = userStatusSchema.safeParse({ status });
  if (!parsed.success) return { error: "Invalid status" };

  const db = createDb(getDbEnv());

  await db.update(users).set({ status, updatedAt: new Date() }).where(eq(users.id, id));
  // If disabled, destroy Auth.js sessions
  if (status === "disabled") {
    await db.delete(authSessions).where(eq(authSessions.userId, id));
  }
  return { success: true };
}

/** Delete a user and their notes. */
export async function deleteUserAction(id: string) {
  await requireAdmin();

  // Get current admin user from Auth.js session
  const { auth } = await import("@/lib/auth-config");
  const session = await auth();

  if (session?.user?.id) {
    const adminId = session.user.id;

    // Prevent self-deletion
    if (adminId === id) {
      return { error: "You cannot delete your own account" };
    }

    // Prevent deleting the last admin
    const db = createDb(getDbEnv());

    const [targetUser] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (targetUser && targetUser.role === "admin") {
      const adminCount = await db.select({ count: count() }).from(users).where(eq(users.role, "admin"));
      const totalAdmins = Number(adminCount[0]?.count ?? 0);

      if (totalAdmins <= 1) {
        return { error: "Cannot delete the last admin user" };
      }
    }
  }

  const db = createDb(getDbEnv());

  await db.delete(users).where(eq(users.id, id));
  return { success: true };
}

export interface AdminNote {
  id: string;
  title: string;
  content: string;
  category: string | null;
  tags: string[] | null;
  isPinned: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: { id: string; name: string; email: string };
}

type NoteRow = typeof notes.$inferSelect;

/** Get all notes across all users for admin. */
export async function getAdminNotesAction({
  page = 1,
  pageSize = 20,
  search,
  userId,
  category,
}: {
  page?: number;
  pageSize?: number;
  search?: string;
  userId?: string;
  category?: string;
}) {
  await requireAdmin();
  const db = createDb(getDbEnv());

  const offset = (page - 1) * pageSize;
  const conditions: ReturnType<typeof and>[] = [];
  if (userId) conditions.push(eq(notes.userId, userId));
  if (category) conditions.push(eq(notes.category, category));
  if (search) {
    const pattern = buildSearchPattern(search);
    conditions.push(or(ilike(notes.title, pattern), ilike(notes.content, pattern)));
  }
  const allConditions = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totalRes] = await Promise.all([
    db
      .select()
      .from(notes)
      .where(allConditions)
      .orderBy(desc(notes.updatedAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: count() }).from(notes).where(allConditions),
  ]);

  const total = Number(totalRes[0]?.count ?? 0);

  return {
    notes: rows.map((r: NoteRow) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      category: r.category,
      tags: r.tags ? JSON.parse(r.tags) : [],
      isPinned: Boolean(r.isPinned),
      isArchived: Boolean(r.isArchived),
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      user: { id: r.userId, name: "", email: "" },
    })),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } as PaginationMeta,
  };
}

type AuditLogRow = typeof auditLogs.$inferSelect;

/** Get audit logs. */
export async function getAuditLogsAction({
  page = 1,
  pageSize = 20,
}: {
  page?: number;
  pageSize?: number;
}) {
  await requireAdmin();
  const db = createDb(getDbEnv());

  const offset = (page - 1) * pageSize;
  const [rows, totalRes] = await Promise.all([
    db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(pageSize).offset(offset),
    db.select({ count: count() }).from(auditLogs),
  ]);

  return {
    logs: rows.map((r: AuditLogRow) => ({
      id: r.id,
      adminId: r.adminId,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      details: r.details ? JSON.parse(r.details) : null,
      createdAt: new Date(r.createdAt),
    })),
    pagination: { page, pageSize, total: Number(totalRes[0]?.count ?? 0), totalPages: Math.ceil(Number(totalRes[0]?.count ?? 0) / pageSize) } as PaginationMeta,
  };
}

/** Get admin dashboard stats. */
export async function getAdminStatsAction() {
  await requireAdmin();
  const db = createDb(getDbEnv());

  const [totalUsers] = await db.select({ count: count() }).from(users);
  const [totalNotes] = await db.select({ count: count() }).from(notes);
  const [activeUsers] = await db.select({ count: count() }).from(users).where(eq(users.status, "active"));
  const recentUsers = await db.select().from(users).orderBy(desc(users.createdAt)).limit(5);
  const recentNotes = await db.select().from(notes).orderBy(desc(notes.createdAt)).limit(5);

  return {
    totalUsers: Number(totalUsers?.count ?? 0),
    totalNotes: Number(totalNotes?.count ?? 0),
    activeUsers: Number(activeUsers?.count ?? 0),
    recentUsers: recentUsers.map((r: UserRow) => ({ id: r.id, name: r.name, email: r.email, createdAt: new Date(r.createdAt) })),
    recentNotes: recentNotes.map((r: NoteRow) => ({ id: r.id, title: r.title, userId: r.userId, createdAt: new Date(r.createdAt) })),
  };
}