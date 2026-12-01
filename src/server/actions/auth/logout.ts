"use server";

import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth-config";

export async function logoutAction() {
  await signOut({ redirect: false });
  redirect("/login");
}