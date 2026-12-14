import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Step 2: Business Rules & POS Simulator",
  description:
    "Cup size shot and syrup recipes, universal modifier upcharges, and live Square/Clover register simulation.",
};

export default function OnboardingRulesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
