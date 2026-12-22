import type { Metadata } from "next";
import { Suspense } from "react";
import AuthPage from "@/components/AuthPage";

export const metadata: Metadata = { title: "Sign in · Election Insight Portal" };

export default function SignInPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#f1f5f2]" />}>
      <AuthPage />
    </Suspense>
  );
}
