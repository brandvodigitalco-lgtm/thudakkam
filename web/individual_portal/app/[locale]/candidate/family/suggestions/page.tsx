import type { Metadata } from "next";

import { SuggestionsPage } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Family suggestions" };

export default function Page() {
  return <SuggestionsPage />;
}
