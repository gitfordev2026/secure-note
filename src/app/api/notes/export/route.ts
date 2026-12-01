export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { createDb } from "@/db/connection";
import { notes } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { exportNotes, getExportFilename, type ExportFormat } from "@/lib/export";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(request.url);
    const format = (searchParams.get("format") || "json") as ExportFormat;

    const db = createDb(getDbEnv());

    const allNotes = await db
      .select()
      .from(notes)
      .where(eq(notes.userId, user.id))
      .orderBy(desc(notes.updatedAt));

    const content = exportNotes(allNotes, format);
    const filename = getExportFilename(format);

    const contentTypeMap: Record<ExportFormat, string> = {
      json: "application/json",
      markdown: "text/markdown",
      text: "text/plain",
    };

    return new NextResponse(content, {
      status: 200,
      headers: {
        "Content-Type": contentTypeMap[format],
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || "Export failed" }, { status: 500 });
  }
}
