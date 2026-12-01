export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/auth";
import { createDb } from "@/db/connection";
import { users, notes } from "@/db/schema";
import { eq, and, or, ilike, count, desc } from "drizzle-orm";
import { userRoleSchema, userStatusSchema, paginationSchema } from "@/validations";
import { buildSearchPattern } from "@/lib/utils";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

type UserRow = typeof users.$inferSelect;
type NoteCountRow = { userId: string; count: number };
type CountRow = { count: number };

/** GET /api/admin/users - list users with optional search */
export async function GET(request: Request) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get("page")) || 1;
    const pageSize = Math.min(Number(searchParams.get("pageSize")) || 20, 100);
    const search = searchParams.get("search") || undefined;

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

    const noteCounts = await db
      .select({ userId: notes.userId, count: count() })
      .from(notes)
      .groupBy(notes.userId);
    const noteCountMap = Object.fromEntries(
      noteCounts.map((r: NoteCountRow) => [r.userId, Number(r.count)]),
    );

    const total = Number(totalRes[0]?.count ?? 0);

    return NextResponse.json({
      users: rows.map((r: UserRow) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        status: r.status,
        noteCount: noteCountMap[r.id] ?? 0,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        lastLoginAt: r.lastLoginAt,
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Forbidden";
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

/** POST /api/admin/users - not used (users sign up themselves) */
export async function POST() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}