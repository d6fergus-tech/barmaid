import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Step 1: Document Intake & OCR Staging",
  description:
    "Multi-source Gemini Vision OCR for business licenses, walk-up menu boards, and distributor delivery invoices.",
};

export default function OnboardingIntakeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
