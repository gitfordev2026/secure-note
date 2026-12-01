"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth";
import { createDb } from "@/db/connection";
import { notes, noteTags } from "@/db/schema";
import { eq, desc, asc, or, ilike, and, count, sql, inArray } from "drizzle-orm";
import { noteSchema, type NoteInput, paginationSchema } from "@/validations";
import type { PaginationMeta } from "@/types";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

function escapeFtsQuery(query: string): string {
  return query
    .trim()
    .replace(/"/g, '""')
    .split(/\s+/)
    .map((term) => term + "*")
    .join(" ");
}

export interface NoteItem {
  id: string;
  userId: string;
  title: string;
  content: string;
  category: string | null;
  tags: string[] | null;
  isPinned: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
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

function parseNote(row: NoteRow, tagMap?: Map<string, string[]>): NoteItem {
  const tags = tagMap?.get(row.id)
    || (row.tags ? (JSON.parse(row.tags) as string[]) : null);

  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    content: row.content,
    category: row.category,
    tags,
    isPinned: Boolean(row.isPinned),
    isArchived: Boolean(row.isArchived),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  };
}

// Helper to delete from contentless FTS5 table using noteId
async function deleteFromFts(db: ReturnType<typeof createDb>, noteId: string) {
  // Delete by noteId directly - works on contentless FTS5 virtual tables
  await db.run(sql`DELETE FROM notes_fts WHERE noteId = ${noteId}`);
}

// Helper to insert/update in contentless FTS5 table
async function upsertFts(db: ReturnType<typeof createDb>, noteId: string, title: string, content: string, category: string | null, tags: string[] | null, userId: string) {
  await db.run(sql`
    INSERT INTO notes_fts (title, content, category, tags, userId, noteId)
    VALUES (${title}, ${content}, ${category ?? ""}, ${tags?.join(",") ?? ""}, ${userId}, ${noteId})
  `);
}

/** Create a new note for the authenticated user. */
export async function createNoteAction(input: NoteInput) {
  const user = await requireUser();
  const parsed = noteSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    return {
      error: first?.message ?? "Invalid input",
    };
  }

  const { title, content, category, tags, isPinned, isArchived } = parsed.data;

  const db = createDb(getDbEnv());

  const [note] = await db
    .insert(notes)
    .values({
      userId: user.id,
      title,
      content,
      category: category ?? null,
      tags: tags && tags.length > 0 ? JSON.stringify(tags) : null, // Legacy column
      isPinned: isPinned ?? false,
      isArchived: isArchived ?? false,
    })
    .returning();

  // Insert tags into junction table
  if (tags && tags.length > 0) {
    await db.insert(noteTags).values(
      tags.map((tag) => ({ noteId: note.id, tag }))
    );
  }

  // Sync FTS table
  await upsertFts(db, note.id, title, content, category ?? null, tags, user.id);

  revalidatePath("/notes");
  revalidatePath("/dashboard");
  revalidatePath("/pinned");
  revalidatePath("/archived");

  return { success: true, note: parseNote(note) };
}

/** Get all notes for the authenticated user with pagination and filters. */
export async function getNotesAction({
  page = 1,
  pageSize = 20,
  search,
  category,
  archived = false,
  pinnedOnly = false,
}: {
  page?: number;
  pageSize?: number;
  search?: string;
  category?: string;
  archived?: boolean;
  pinnedOnly?: boolean;
}) {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const offset = (page - 1) * pageSize;

  const conditions: ReturnType<typeof and>[] = [eq(notes.userId, user.id)];
  if (archived !== undefined) {
    conditions.push(eq(notes.isArchived, archived));
  }
  if (pinnedOnly) {
    conditions.push(eq(notes.isPinned, true));
  }
  if (category) {
    conditions.push(eq(notes.category, category));
  }
  if (search) {
    // Use the search pattern utility for wildcard-safe search
    const { buildSearchPattern } = await import("@/lib/utils");
    const pattern = buildSearchPattern(search);
    conditions.push(or(ilike(notes.title, pattern), ilike(notes.content, pattern)));
  }

  const allConditions = and(...conditions);

  const [resultRows, totalResult] = await Promise.all([
    db
      .select()
      .from(notes)
      .where(allConditions)
      .orderBy(desc(notes.isPinned), desc(notes.updatedAt))
      .limit(pageSize)
      .offset(offset),
    db
      .select({ count: count() })
      .from(notes)
      .where(allConditions),
  ]);

  // Fetch tags for these notes
  const noteIds = resultRows.map((r) => r.id);
  const tagMap = await getTagsForNotes(db, noteIds);

  const total = Number(totalResult[0]?.count ?? 0);
  const totalPages = Math.ceil(total / pageSize);

  return {
    notes: resultRows.map((row) => parseNote(row, tagMap)),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
    } as PaginationMeta,
  };
}

/** Get a single note by ID (only if owned by the user). */
export async function getNoteByIdAction(id: string) {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const [note] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)))
    .limit(1);

  if (!note) return { error: "Note not found" };

  const tagMap = await getTagsForNotes(db, [id]);
  return { note: parseNote(note, tagMap) };
}

/** Update a note (only if owned by the user). */
export async function updateNoteAction(id: string, input: Partial<NoteInput>) {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  // Verify ownership
  const [existing] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)))
    .limit(1);

  if (!existing) return { error: "Note not found" };

  const parsed = noteSchema.partial().safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    return {
      error: first?.message ?? "Invalid input",
    };
  }

  const updateData: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
  if (updateData.tags && Array.isArray(updateData.tags)) {
    updateData.tags = JSON.stringify(updateData.tags); // Legacy column
  }

  await db
    .update(notes)
    .set(updateData)
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)));

  // Update tags in junction table if provided
  if (parsed.data.tags !== undefined) {
    await db.delete(noteTags).where(eq(noteTags.noteId, id));
    if (parsed.data.tags.length > 0) {
      await db.insert(noteTags).values(
        parsed.data.tags.map((tag) => ({ noteId: id, tag }))
      );
    }
  }

  // Sync FTS table
  const title = parsed.data.title ?? existing.title;
  const content = parsed.data.content ?? existing.content;
  const category = parsed.data.category ?? existing.category;
  const tags = parsed.data.tags ?? (existing.tags ? JSON.parse(existing.tags) : null);

  await deleteFromFts(db, id);
  await upsertFts(db, id, title, content, category, tags, user.id);

  // Fetch updated note with tags
  const [updated] = await db
    .select()
    .from(notes)
    .where(eq(notes.id, id))
    .limit(1);
  const tagMap = await getTagsForNotes(db, [id]);

  revalidatePath("/notes");
  revalidatePath(`/notes/${id}`);
  revalidatePath("/dashboard");

  return { success: true, note: parseNote(updated, tagMap) };
}

/** Delete a note (only if owned by the user). */
export async function deleteNoteAction(id: string) {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const [existing] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)))
    .limit(1);

  if (!existing) return { error: "Note not found" };

  // Delete from FTS table
  await deleteFromFts(db, id);

  // Delete tags from junction table (cascade will handle this, but explicit for clarity)
  await db.delete(noteTags).where(eq(noteTags.noteId, id));
  await db.delete(notes).where(and(eq(notes.id, id), eq(notes.userId, user.id)));

  revalidatePath("/notes");
  revalidatePath("/dashboard");
  revalidatePath("/pinned");
  revalidatePath("/archived");

  return { success: true };
}

/** Toggle pin status of a note. */
export async function togglePinNoteAction(id: string) {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const [note] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)))
    .limit(1);

  if (!note) return { error: "Note not found" };

  const isPinnedVal = Boolean(note.isPinned);
  const [updated] = await db
    .update(notes)
    .set({ isPinned: !isPinnedVal, updatedAt: new Date() })
    .where(and(eq(notes.id, id), eq(notes.userId, user.id)))
    .returning();

  // Sync FTS table
  const tags = note.tags ? JSON.parse(note.tags) : null;
  await deleteFromFts(db, id);
  await upsertFts(db, id, updated.title, updated.content, updated.category, tags, user.id);

  revalidatePath("/notes");
  revalidatePath("/pinned");
  revalidatePath("/dashboard");

  const tagMap = await getTagsForNotes(db, [id]);
  return { success: true, note: parseNote(updated, tagMap) };
}

/** Get distinct categories for the user. */
export async function getCategoriesAction() {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const rows = await db
    .selectDistinct({ category: notes.category })
    .from(notes)
    .where(
      and(eq(notes.userId, user.id), and(eq(notes.isArchived, false), sql`${notes.category} IS NOT NULL`)),
    );

  return rows.map((r) => r.category).filter(Boolean) as string[];
}

/** Get note stats for dashboard. */
export async function getNotesStatsAction() {
  const user = await requireUser();
  const db = createDb(getDbEnv());

  const [total] = await db
    .select({ count: count() })
    .from(notes)
    .where(eq(notes.userId, user.id));
  const [archivedCount] = await db
    .select({ count: count() })
    .from(notes)
    .where(and(eq(notes.userId, user.id), eq(notes.isArchived, true)));
  const [pinnedCount] = await db
    .select({ count: count() })
    .from(notes)
    .where(and(eq(notes.userId, user.id), eq(notes.isPinned, true)));

  return {
    total: Number(total?.count ?? 0),
    archived: Number(archivedCount?.count ?? 0),
    pinned: Number(pinnedCount?.count ?? 0),
  };
}