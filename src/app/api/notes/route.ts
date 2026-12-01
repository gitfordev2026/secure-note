export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { createDb } from "@/db/connection";
import { notes, noteTags } from "@/db/schema";
import { eq, desc, and, or, ilike, count, inArray } from "drizzle-orm";
import { noteSchema } from "@/validations";
import { sanitizeNoteContent } from "@/lib/sanitize";
import { buildSearchPattern, createErrorResponse } from "@/lib/utils";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

type NoteRow = typeof notes.$inferSelect;
type NoteTagRow = { noteId: string; tag: string };
type CountRow = { count: number };

async function getTagsForNotes(db: ReturnType<typeof createDb>, noteIds: string[]): Promise<Map<string, string[]>> {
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

function formatNote(r: NoteRow, tagMap?: Map<string, string[]>) {
  const tags = tagMap?.get(r.id)
    || (r.tags ? JSON.parse(r.tags) : []);

  return {
    id: r.id,
    title: r.title,
    content: sanitizeNoteContent(r.content),
    category: r.category,
    tags,
    isPinned: Boolean(r.isPinned),
    isArchived: Boolean(r.isArchived),
    updatedAt: r.updatedAt,
    createdAt: r.createdAt,
  };
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get("page")) || 1;
    const pageSize = Math.min(Number(searchParams.get("pageSize")) || 20, 100);
    const search = searchParams.get("search") || undefined;
    const category = searchParams.get("category") || undefined;
    const archived = searchParams.get("archived") === "true";
    const pinnedOnly = searchParams.get("pinned") === "true";

    const db = createDb(getDbEnv());

    const offset = (page - 1) * pageSize;
    const conditions: ReturnType<typeof and>[] = [eq(notes.userId, user.id)];
    if (archived !== undefined) conditions.push(eq(notes.isArchived, archived));
    if (pinnedOnly) conditions.push(eq(notes.isPinned, true));
    if (category) conditions.push(eq(notes.category, category));
    if (search) {
      const pattern = buildSearchPattern(search);
      conditions.push(or(ilike(notes.title, pattern), ilike(notes.content, pattern)));
    }

    const allConditions = conditions.length > 1 ? and(...conditions) : conditions[0];

    const [rows, totalRes] = await Promise.all([
      db.select().from(notes).where(allConditions).orderBy(desc(notes.isPinned), desc(notes.updatedAt)).limit(pageSize).offset(offset),
      db.select({ count: count() }).from(notes).where(allConditions),
    ]);

    const total = Number(totalRes[0]?.count ?? 0);

    // Fetch tags for these notes
    const noteIds = rows.map((r) => r.id);
    const tagMap = await getTagsForNotes(db, noteIds);

    return NextResponse.json({
      notes: rows.map((r: NoteRow) => formatNote(r, tagMap)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (e: unknown) {
    return createErrorResponse(e, 401);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = await request.json();
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues?.[0];
      return NextResponse.json({ error: first?.message ?? "Invalid input" }, { status: 400 });
    }

    const { title, content, category, tags, isPinned, isArchived } = parsed.data;
    const db = createDb(getDbEnv());

    const [note] = await db.insert(notes).values({
      userId: user.id,
      title,
      content,
      category: category ?? null,
      tags: tags && tags.length > 0 ? JSON.stringify(tags) : null,
      isPinned: isPinned ?? false,
      isArchived: isArchived ?? false,
    }).returning();

    // Insert tags into junction table
    if (tags && tags.length > 0) {
      await db.insert(noteTags).values(
        tags.map((tag: string) => ({ noteId: note.id, tag }))
      );
    }

    const tagMap = await getTagsForNotes(db, [note.id]);
    return NextResponse.json({ success: true, note: formatNote(note, tagMap) });
  } catch (e: unknown) {
    return createErrorResponse(e, 401);
  }
}