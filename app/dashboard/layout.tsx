import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Master Command Center",
  description:
    "Multi-client POS optimization command console and layered merchant onboarding folders.",
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
