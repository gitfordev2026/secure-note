import { auth } from "@/lib/auth-edge";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Security headers for all responses
const SECURITY_HEADERS: Record<string, string> = {
  // Prevent clickjacking
  "X-Frame-Options": "DENY",
  // Prevent MIME-type sniffing
  "X-Content-Type-Options": "nosniff",
  // Control referrer information
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // Enable XSS filter in older browsers
  "X-XSS-Protection": "1; mode=block",
  // Content Security Policy
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://cdnjs.cloudflare.com https://unpkg.com",
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://unpkg.com",
    "img-src 'self' data: https:",
    "font-src 'self' https://cdnjs.cloudflare.com https://unpkg.com data:",
    "connect-src 'self' https: wss:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
  // Permissions policy - restrict sensitive browser features
  "Permissions-Policy": [
    "camera=()",
    "microphone=()",
    "geolocation=()",
    "payment=()",
    "usb=()",
    "magnetometer=()",
    "accelerometer=()",
    "gyroscope=()",
  ].join(", "),
};

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/notes/:path*",
    "/pinned/:path*",
    "/archived/:path*",
    "/settings/:path*",
    "/admin/:path*",
    "/api/notes/:path*",
    "/api/admin/:path*",
    "/api/ai/:path*",
    "/api/csrf-token",
    "/login",
    "/auth/login",
    "/auth/signup",
    "/auth/forgot-password",
    "/signup",
    "/forgot-password",
  ],
};

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/notes",
  "/pinned",
  "/archived",
  "/settings",
  "/admin",
];
const AUTH_PREFIXES = ["/auth/login", "/auth/signup", "/auth/forgot-password", "/login", "/signup", "/forgot-password"];

export async function middleware(request: NextRequest) {
  const session = await auth();
  const response = NextResponse.next();

  const isProtected = PROTECTED_PREFIXES.some((p) =>
    request.nextUrl.pathname.startsWith(p),
  );
  const isAuthRoute = AUTH_PREFIXES.some((p) =>
    request.nextUrl.pathname.startsWith(p),
  );

  // Check if this is a signup success redirect - don't add callbackUrl in this case
  const isSignupSuccessRedirect = request.nextUrl.pathname === "/login" &&
    request.nextUrl.searchParams.has("signup");

  // Apply security headers to all responses
  Object.entries(SECURITY_HEADERS).forEach(([key, value]) => {
    response.headers.set(key, value);
  });

  console.log("[Middleware] pathname:", request.nextUrl.pathname, "isProtected:", isProtected, "isAuthRoute:", isAuthRoute, "hasSession:", !!session?.user, "isSignupSuccessRedirect:", isSignupSuccessRedirect);

  // No session - redirect protected routes to login
  if (!session?.user) {
    if (isProtected) {
      const url = new URL("/login", request.url);
      // Don't add callbackUrl if this is a signup success redirect
      if (!isSignupSuccessRedirect) {
        url.searchParams.set("callbackUrl", request.nextUrl.pathname);
      }
      console.log("[Middleware] Redirecting to login with callbackUrl:", url.toString());
      return NextResponse.redirect(url);
    }
    // Unauthenticated user on auth route (login, signup, etc.) - allow access
    console.log("[Middleware] Allowing unauthenticated access to auth route");
    return response;
  }

  // Valid session - redirect auth routes to dashboard
  if (isAuthRoute) {
    console.log("[Middleware] Redirecting authenticated user from auth route to dashboard");
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  // Add user info to headers for downstream use
  const userId = session.user.id ?? "";
  const userRole = (session.user as any).role ?? "user";
  const userEmail = session.user.email ?? "";
  response.headers.set("x-user-id", userId);
  response.headers.set("x-user-role", userRole);
  response.headers.set("x-user-email", userEmail);

  return response;
}