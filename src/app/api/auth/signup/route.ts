import { NextRequest, NextResponse } from "next/server";
import { signupSchema } from "@/validations";
import { hashPassword } from "@/lib/crypto";
import { createDb } from "@/db/connection";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { checkRateLimit, rateLimiters } from "@/lib/rate-limit";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";
import { validateCsrfToken, CSRF_COOKIE_NAME } from "@/lib/csrf";

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

// Parse cookies from request headers (works in Cloudflare Workers)
function parseCookies(request: NextRequest): Record<string, string> {
  const cookieHeader = request.headers.get("Cookie") || "";
  const cookies: Record<string, string> = {};
  cookieHeader.split(";").forEach((cookie) => {
    const [name, ...rest] = cookie.trim().split("=");
    if (name && rest.length > 0) {
      cookies[name] = rest.join("=");
    }
  });
  return cookies;
}

export async function POST(request: NextRequest) {
  try {
    // Validate CSRF token - check both custom and Auth.js cookies
    const parsedCookies = parseCookies(request);
    const cookieToken = parsedCookies[CSRF_COOKIE_NAME] ?? parsedCookies["__Host-authjs.csrf-token"] ?? null;
    const csrfValidation = validateCsrfToken(request.headers, cookieToken);
    if (!csrfValidation.valid) {
      return NextResponse.json(
        { error: csrfValidation.error || "Invalid CSRF token" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const parsed = signupSchema.safeParse(body);

    if (!parsed.success) {
      const first = parsed.error.issues?.[0];
      return NextResponse.json(
        { error: first?.message ?? "Invalid input" },
        { status: 400 }
      );
    }

    const { name, email, password } = parsed.data;

    // Rate limiting: 5 requests per minute per email
    const rateLimitResult = await checkRateLimit(email, rateLimiters.auth);
    if (!rateLimitResult.allowed) {
      return NextResponse.json(
        { error: "Too many signup attempts. Please try again later.", retryAfter: rateLimitResult.retryAfter },
        { status: 429 }
      );
    }

    const db = createDb(getDbEnv());

    // Check for duplicate email
    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      );
    }

    // Hash password and create user
    const passwordHash = await hashPassword(password);

    const [user] = await db
      .insert(users)
      .values({
        name,
        email,
        password: passwordHash,
        role: "user",
        status: "active",
      })
      .returning();

    // Return success - user will need to login separately
    // (signIn doesn't work reliably in API routes on Cloudflare Workers)
    return NextResponse.json({
      success: true,
      redirectTo: "/auth/login?signup=success",
    });
  } catch (e: unknown) {
    console.error("Signup error:", e);
    const errorMessage = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json(
      { error: `Signup failed: ${errorMessage}` },
      { status: 500 }
    );
  }
}