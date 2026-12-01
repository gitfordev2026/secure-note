"use client";

import * as React from "react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, Lock, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";
import { useCsrf } from "@/hooks/use-csrf";

interface SignupFormValues {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export default function SignupPage() {
  const router = useRouter();
  const { token: csrfToken, loading: csrfLoading, refresh: refreshCsrf } = useCsrf();
  const [form, setForm] = React.useState<SignupFormValues>({ name: "", email: "", password: "", confirmPassword: "" });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (csrfToken) {
        headers["x-csrf-token"] = csrfToken;
      }

      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers,
        body: JSON.stringify(form),
      });
      const data = await res.json();
      console.log('[Signup] API Response:', data);

      if (!res.ok) {
        // Refresh CSRF token on error in case it was invalidated
        refreshCsrf();
        setError(data.error || "Signup failed");
        setLoading(false);
        return;
      }

      console.log('[Signup] Redirecting to:', data.redirectTo || '/dashboard (fallback)');
      if (data.redirectTo) {
        router.push(data.redirectTo);
      } else {
        router.push("/dashboard");
      }
    } catch {
      setError("An unexpected error occurred");
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Create an account</CardTitle>
          <CardDescription>
            Join NoteApp to start taking notes securely.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Full name</Label>
                <Input id="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={100} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} type="email" required />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input id="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} type="password" required minLength={8} maxLength={128} />
              <p className="text-xs text-muted-foreground">
                Must contain uppercase, lowercase, a number, and a special character
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <Input id="confirmPassword" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} type="password" required />
            </div>
            {error && (
              <div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">{error}</div>
            )}
            {csrfLoading && (
              <div className="flex items-center justify-center py-2">
                <span className="text-xs text-muted-foreground">Initializing security...</span>
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loading || !csrfToken || csrfLoading}>
              {loading ? "Creating account..." : "Create account"}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </form>
        </CardContent>
        <CardFooter className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground text-center">
            Already have an account?{" "}
            <Link href="/login" className="text-primary underline decoration-primary decoration-2">
              Sign in
            </Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
