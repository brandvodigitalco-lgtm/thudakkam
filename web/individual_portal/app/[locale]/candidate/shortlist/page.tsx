import type { Metadata } from "next";

import { ShortlistPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Shortlist" };

export default function Page() {
  return <ShortlistPage />;
}
