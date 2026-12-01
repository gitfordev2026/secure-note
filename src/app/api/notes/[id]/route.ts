export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { createDb } from "@/db/connection";
import { notes, noteTags } from "@/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { noteSchema } from "@/validations";
import { sanitizeNoteContent } from "@/lib/sanitize";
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

type NoteRow = typeof notes.$inferSelect;
type NoteTagRow = { noteId: string; tag: string };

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

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const db = createDb(getDbEnv());

    const [note] = await db.select().from(notes).where(and(eq(notes.id, id), eq(notes.userId, user.id))).limit(1);
    if (!note) {
      return NextResponse.json({ error: "Note not found" }, { status: 404 });
    }

    const tagMap = await getTagsForNotes(db, [id]);
    return NextResponse.json({ note: formatNote(note, tagMap) });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Unauthorized";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}

export async function PUT(request: Request, { params }: RouteParams) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const body = await request.json();
    const parsed = noteSchema.partial().safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues?.[0];
      return NextResponse.json({ error: first?.message ?? "Invalid input" }, { status: 400 });
    }

    const db = createDb(getDbEnv());

    const [existing] = await db.select().from(notes).where(and(eq(notes.id, id), eq(notes.userId, user.id))).limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Note not found" }, { status: 404 });
    }

    const updateData: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (updateData.content) updateData.content = sanitizeNoteContent(updateData.content as string, true);
    if (updateData.tags && Array.isArray(updateData.tags)) updateData.tags = JSON.stringify(updateData.tags);

    await db.update(notes).set(updateData).where(and(eq(notes.id, id), eq(notes.userId, user.id)));

    // Update tags in junction table if provided
    if (parsed.data.tags !== undefined) {
      await db.delete(noteTags).where(eq(noteTags.noteId, id));
      if (parsed.data.tags.length > 0) {
        await db.insert(noteTags).values(
          parsed.data.tags.map((tag: string) => ({ noteId: id, tag }))
        );
      }
    }

    const [note] = await db.select().from(notes).where(eq(notes.id, id)).limit(1);
    const tagMap = await getTagsForNotes(db, [id]);
    return NextResponse.json({ success: true, note: formatNote(note, tagMap) });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Unauthorized";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const db = createDb(getDbEnv());

    const [existing] = await db.select().from(notes).where(and(eq(notes.id, id), eq(notes.userId, user.id))).limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Note not found" }, { status: 404 });
    }

    // Delete tags from junction table (cascade handles this, but explicit for clarity)
    await db.delete(noteTags).where(eq(noteTags.noteId, id));
    await db.delete(notes).where(and(eq(notes.id, id), eq(notes.userId, user.id)));
    return NextResponse.json({ success: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Unauthorized";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}