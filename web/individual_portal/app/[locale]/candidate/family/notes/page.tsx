import type { Metadata } from "next";

import { NotesPage } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Family notes" };

export default function Page() {
  return <NotesPage />;
}
