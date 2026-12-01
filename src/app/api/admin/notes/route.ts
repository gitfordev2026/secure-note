export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/auth";
import { createDb } from "@/db/connection";
import { notes, users, noteTags } from "@/db/schema";
import { eq, and, or, ilike, count, desc, inArray } from "drizzle-orm";
import { buildSearchPattern } from "@/lib/utils";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

async function getTagsForNotes(db: any, noteIds: string[]): Promise<Map<string, string[]>> {
  if (noteIds.length === 0) return new Map();

  const tagRows = await db
    .select({ noteId: noteTags.noteId, tag: noteTags.tag })
    .from(noteTags)
    .where(inArray(noteTags.noteId, noteIds));

  const tagMap = new Map<string, string[]>();
  for (const row of tagRows) {
    const existing = tagMap.get(row.noteId) || [];
    existing.push(row.tag);
    tagMap.set(row.noteId, existing);
  }
  return tagMap;
}

function formatNote(r: any, ownerMap: Record<string, any>, tagMap?: Map<string, string[]>) {
  const tags = tagMap?.get(r.id)
    || (r.tags ? JSON.parse(r.tags) : []);

  return {
    id: r.id,
    title: r.title,
    content: r.content,
    category: r.category,
    tags,
    isPinned: Boolean(r.isPinned),
    isArchived: Boolean(r.isArchived),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    user: ownerMap[r.userId] || { name: "Unknown", email: "—" },
  };
}

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get("page")) || 1;
    const pageSize = Math.min(Number(searchParams.get("pageSize")) || 20, 100);
    const search = searchParams.get("search") || undefined;
    const userId = searchParams.get("userId") || undefined;
    const category = searchParams.get("category") || undefined;

    const db = createDb(getDbEnv());

    const offset = (page - 1) * pageSize;
    const conditions = [];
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

    const total = Number((totalRes[0] as any).count ?? 0);

    // Fetch owner names
    const userIds = [...new Set(rows.map((r: any) => r.userId))];
    const ownerRows = await db.select().from(users).where(userIds.length ? inArray(users.id, userIds) : eq(users.id, "none"));
    const ownerMap = Object.fromEntries(ownerRows.map((o: any) => [o.id, { name: o.name, email: o.email }]));

    // Fetch tags for these notes
    const noteIds = rows.map((r) => r.id);
    const tagMap = await getTagsForNotes(db, noteIds);

    return NextResponse.json({
      notes: rows.map((r: any) => formatNote(r, ownerMap, tagMap)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || "Forbidden" }, { status: 403 });
  }
}

export async function POST() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}