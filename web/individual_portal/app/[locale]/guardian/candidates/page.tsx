import type { Metadata } from "next";

import { LinkedCandidates } from "@/components/family/guardian";

export const metadata: Metadata = { title: "Linked candidates" };

export default function Page() {
  return <LinkedCandidates />;
}
