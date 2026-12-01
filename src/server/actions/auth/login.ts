"use server";

import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth-config";
import { loginSchema, type LoginInput } from "@/validations";
import { checkRateLimit, getClientIdentifier, rateLimiters } from "@/lib/rate-limit";

export async function loginAction(formData: FormData) {
  // Rate limiting: 5 requests per minute per email
  const email = formData.get("email") as string;
  if (email) {
    const rateLimitResult = await checkRateLimit(email, rateLimiters.auth);
    if (!rateLimitResult.allowed) {
      return {
        error: "Too many login attempts. Please try again later.",
        retryAfter: rateLimitResult.retryAfter,
      };
    }
  }

  const raw = {
    email: formData.get("email"),
    password: formData.get("password"),
    rememberMe: formData.get("rememberMe") === "on",
  };

  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    return { error: first ? (first as any).message : "Invalid input" };
  }

  const { email: parsedEmail, password, rememberMe } = parsed.data;
  const rememberMeStr = rememberMe ? "true" : "false";

  try {
    // Use Auth.js signIn with credentials provider
    const result = await signIn("credentials", {
      email: parsedEmail,
      password,
      rememberMe: rememberMeStr,
      redirect: false,
    });

    if (result?.error) {
      // Handle specific error messages from authorize callback
      if (result.error.startsWith("RATE_LIMITED:")) {
        const retryAfter = result.error.split(":")[1];
        return {
          error: "Too many login attempts. Please try again later.",
          retryAfter: parseInt(retryAfter),
        };
      }
      if (result.error.startsWith("LOCKED:")) {
        const retryAfter = result.error.split(":")[1];
        return {
          error: "Account temporarily locked due to too many failed attempts. Please try again later.",
          retryAfter: parseInt(retryAfter),
        };
      }
      if (result.error === "DISABLED") {
        return { error: "This account has been disabled. Contact support." };
      }
      if (result.error === "INVALID_CREDENTIALS") {
        return { error: "Invalid email or password" };
      }
      return { error: "Invalid email or password" };
    }

    // Success - redirect based on role
    const session = await signIn("credentials", {
      email: parsedEmail,
      password,
      rememberMe: rememberMeStr,
      redirect: false,
    });

    // Get the user from the session to determine redirect
    const { auth } = await import("@/lib/auth-config");
    const userSession = await auth();
    const redirectTo = (userSession?.user as any)?.role === "admin" ? "/admin" : "/dashboard";
    redirect(redirectTo);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT")) {
      throw error; // Re-throw redirect
    }
    return { error: "An error occurred during login" };
  }
}