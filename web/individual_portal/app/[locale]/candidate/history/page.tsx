import type { Metadata } from "next";

import { HistoryPage } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Profile history" };

export default function Page() {
  return <HistoryPage />;
}
