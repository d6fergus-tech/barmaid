import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Step 3: Cloud POS Connection",
  description:
    "Ephemeral Square and Clover POS authentication and live cloud catalog snapshot verification.",
};

export default function OnboardingConnectLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
