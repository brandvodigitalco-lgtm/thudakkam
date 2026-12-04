import type { Metadata } from "next";

import { InterestsPage } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Interests" };

export default function Page() {
  return <InterestsPage />;
}
