import type { Metadata } from "next";

import { MyPreferencesPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Partner preferences" };

export default function Page() {
  return <MyPreferencesPage />;
}
