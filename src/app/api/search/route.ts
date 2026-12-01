import { auth } from "@/lib/auth-edge";
import { NextResponse } from "next/server";
import { createDbFromCloudflareEnv } from "@/lib/cloudflare-env";
import { sql } from "drizzle-orm";

export async function GET(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const query = searchParams.get("q");
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 50);
    const offset = parseInt(searchParams.get("offset") || "0");

    if (!query || query.trim().length < 2) {
      return NextResponse.json({ results: [], total: 0 });
    }

    const db = createDbFromCloudflareEnv();
    if (!db) {
      return NextResponse.json({ error: "Database not available" }, { status: 503 });
    }

    // Sanitize the query for FTS5 - escape special characters
    const sanitizedQuery = query
      .trim()
      .replace(/"/g, '""')
      .split(/\s+/)
      .map((term) => term + "*")
      .join(" ");

    // Search using FTS5 virtual table
    const results = await db.run(sql`
      SELECT
        n.id,
        n.title,
        n.content,
        n.category,
        n.tags,
        n.isPinned,
        n.isArchived,
        n.createdAt,
        n.updatedAt,
        snippet(notes_fts, 1, '<mark>', '</mark>', '...', 32) as snippet
      FROM notes_fts
      JOIN notes n ON n.id = notes_fts.noteId
      WHERE notes_fts MATCH ${sanitizedQuery}
        AND n.userId = ${session.user.id}
        AND n.isArchived = 0
      ORDER BY rank
      LIMIT ${limit} OFFSET ${offset}
    `);

    // Get total count for pagination
    const countResult = await db.run(sql`
      SELECT COUNT(*) as total
      FROM notes_fts
      JOIN notes n ON n.id = notes_fts.noteId
      WHERE notes_fts MATCH ${sanitizedQuery}
        AND n.userId = ${session.user.id}
        AND n.isArchived = 0
    `);

    const total = countResult.rows[0]?.total as number || 0;

    return NextResponse.json({
      results: results.rows,
      total,
      query,
      limit,
      offset,
    });
  } catch (error) {
    console.error("Search error:", error);
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}