import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Step 5: Review & Canonical Sync",
  description:
    "Pre-flight deployment verification, dual-mode Square Cloud v2 batch upsert, and canonical SipCash Supabase sync.",
};

export default function OnboardingReviewLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
