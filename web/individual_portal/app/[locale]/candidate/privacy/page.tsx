import type { Metadata } from "next";

import { PrivacyPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Privacy" };

export default function Page() {
  return <PrivacyPage />;
}
