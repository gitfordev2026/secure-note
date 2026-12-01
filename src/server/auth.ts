"use server";

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth-config";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  status: "active" | "disabled";
};

/** Get the authenticated user from the session. Returns null if not authenticated. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user || !session.user.id) return null;

  return {
    id: session.user.id,
    name: session.user.name || "",
    email: session.user.email || "",
    role: (session.user as any).role || "user",
    status: (session.user as any).status || "active",
  };
}

/** Require authentication; redirect to login if not authenticated. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  return user;
}

/** Require admin role; redirect or throw if not admin. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "admin") {
    redirect("/dashboard");
  }
  return user;
}

/** Get session without redirecting. Useful for layouts. */
export async function getSession() {
  return await auth();
}