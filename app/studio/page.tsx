import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Step 4: Register Ergonomics Studio",
  description:
    "5×4 Register Ergonomics Layout Studio and high-velocity grid optimizer for Square and Clover POS.",
};

export default async function StudioRouteRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedParams = await searchParams;
  const query = new URLSearchParams();
  query.set("tab", "studio");

  for (const [key, value] of Object.entries(resolvedParams)) {
    if (key === "tab" || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        query.append(key, item);
      }
    } else {
      query.set(key, value);
    }
  }

  redirect(`/?${query.toString()}`);
}
