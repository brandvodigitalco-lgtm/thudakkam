import type { Metadata } from "next";

import { SuccessStoryPage } from "@/components/candidate/assist";

export const metadata: Metadata = { title: "Share your story" };

export default function Page() {
  return <SuccessStoryPage />;
}
