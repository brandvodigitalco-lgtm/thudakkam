import type { Metadata } from "next";

import { FamilyPage } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Family" };

export default function Page() {
  return <FamilyPage />;
}
