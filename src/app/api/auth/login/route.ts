import { NextRequest, NextResponse } from "next/server";
import { loginSchema } from "@/validations";
import { validateCsrfToken, CSRF_COOKIE_NAME } from "@/lib/csrf";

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
    const parsed = loginSchema.safeParse(body);

    if (!parsed.success) {
      const first = parsed.error.issues?.[0];
      return NextResponse.json(
        { error: first?.message ?? "Invalid input" },
        { status: 400 }
      );
    }

    const { email, password, rememberMe } = parsed.data;

    // For login, we should use the standard Auth.js callback endpoint
    // This custom API is a fallback - in practice, the client should POST to /api/auth/callback/credentials
    // But for API consistency, we return the redirect URL
    const callbackUrl = new URL("/api/auth/callback/credentials", request.url);
    callbackUrl.searchParams.set("email", email);
    callbackUrl.searchParams.set("password", password);
    callbackUrl.searchParams.set("rememberMe", rememberMe ? "true" : "false");
    callbackUrl.searchParams.set("csrfToken", cookieToken || "");
    callbackUrl.searchParams.set("redirect", "false");
    callbackUrl.searchParams.set("callbackUrl", "/dashboard");

    return NextResponse.json({
      success: true,
      redirectTo: callbackUrl.toString(),
    });
  } catch (e: unknown) {
    console.error("Login error:", e);
    const errorMessage = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json(
      { error: `Login failed: ${errorMessage}` },
      { status: 500 }
    );
  }
}