export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth-config";
import { createDb } from "@/db/connection";
import { users, authSessions } from "@/db/schema";
import { eq } from "drizzle-orm";
import { userRoleSchema, userStatusSchema } from "@/validations";
import { getCsrfTokenFromCookies, validateCsrfToken } from "@/lib/csrf";
import { count } from "drizzle-orm";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

interface RouteParams {
  params: Promise<{ id: string }>;
}

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

type UserRow = typeof users.$inferSelect;
type CountRow = { count: number };

async function validateCsrf(request: Request): Promise<NextResponse | null> {
  const cookieToken = await getCsrfTokenFromCookies();
  const validation = validateCsrfToken(request.headers, cookieToken);

  if (!validation.valid) {
    return NextResponse.json(
      { error: validation.error || "CSRF validation failed" },
      { status: 403 },
    );
  }
  return null;
}

function getAdminSession(): { id: string; role: string } | null {
  // This is a placeholder - the actual session is checked in each handler
  return null;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user || (session.user as { role?: string }).role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const db = createDb(getDbEnv());

    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json({ user });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Forbidden";
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    // CSRF validation for state-changing operations
    const csrfError = await validateCsrf(request);
    if (csrfError) return csrfError;

    const session = await auth();
    if (!session?.user || (session.user as { role?: string }).role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const db = createDb(getDbEnv());

    if (body.role !== undefined) {
      const parsed = userRoleSchema.safeParse({ role: body.role });
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid role" }, { status: 400 });
      }
      await db.update(users).set({ role: body.role, updatedAt: new Date() }).where(eq(users.id, id));
    }

    if (body.status !== undefined) {
      const parsed = userStatusSchema.safeParse({ status: body.status });
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400 });
      }
      await db.update(users).set({ status: body.status, updatedAt: new Date() }).where(eq(users.id, id));
      if (body.status === "disabled") {
        // Delete Auth.js sessions for this user
        await db.delete(authSessions).where(eq(authSessions.userId, id));
      }
    }

    return NextResponse.json({ success: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Forbidden";
    return NextResponse.json({ error: message }, { status: 403 });
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    // CSRF validation for state-changing operations
    const csrfError = await validateCsrf(request);
    if (csrfError) return csrfError;

    const session = await auth();
    if (!session?.user || (session.user as { role?: string }).role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const db = createDb(getDbEnv());

    // Prevent self-deletion
    if (session.user.id === id) {
      return NextResponse.json(
        { error: "You cannot delete your own account" },
        { status: 400 }
      );
    }

    // Prevent deleting the last admin
    const [targetUser] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (targetUser && targetUser.role === "admin") {
      const adminCount = await db.select({ count: count() }).from(users).where(eq(users.role, "admin"));
      const totalAdmins = Number(adminCount[0]?.count ?? 0);

      if (totalAdmins <= 1) {
        return NextResponse.json(
          { error: "Cannot delete the last admin user" },
          { status: 400 }
        );
      }
    }

    await db.delete(users).where(eq(users.id, id));
    return NextResponse.json({ success: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Forbidden";
    return NextResponse.json({ error: message }, { status: 403 });
  }
}