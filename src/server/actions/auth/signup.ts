"use server";

import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth-config";
import { signupSchema, type SignupInput } from "@/validations";
import { hashPassword } from "@/lib/crypto";
import { createDb } from "@/db/connection";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { checkRateLimit, rateLimiters } from "@/lib/rate-limit";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

function getDbEnv() {
  return {
    DB: getDBBinding(),
    SESSION_SECRET: getSessionSecret(),
  };
}

export async function signupAction(formData: FormData) {
  // Rate limiting: 5 requests per minute per email
  const email = formData.get("email") as string;
  if (email) {
    const rateLimitResult = await checkRateLimit(email, rateLimiters.auth);
    if (!rateLimitResult.allowed) {
      return {
        error: "Too many signup attempts. Please try again later.",
        retryAfter: rateLimitResult.retryAfter,
      };
    }
  }

  const raw = {
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  };

  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    return { error: first ? (first as any).message : "Invalid input" };
  }

  const { name, email: parsedEmail, password } = parsed.data;

  const db = createDb(getDbEnv());

  // Check for duplicate email
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, parsedEmail))
    .limit(1);

  if (existing) {
    return { error: "An account with this email already exists" };
  }

  // Hash password and create user (using 'password' field for Auth.js compatibility)
  const passwordHash = await hashPassword(password);

  const [user] = await db
    .insert(users)
    .values({
      name,
      email: parsedEmail,
      password: passwordHash, // Auth.js uses 'password' field
      role: "user",
      status: "active",
    })
    .returning();

  // Sign in the user automatically after signup
  const result = await signIn("credentials", {
    email: parsedEmail,
    password,
    rememberMe: "false",
    redirect: false,
  });

  if (result?.error) {
    // If auto-signin fails, redirect to login
    redirect("/login?signup=success");
  }

  redirect("/dashboard");
}