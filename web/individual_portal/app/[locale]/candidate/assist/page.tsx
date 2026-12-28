import type { Metadata } from "next";

import { AssistPage } from "@/components/candidate/assist";

export const metadata: Metadata = { title: "Help from our team" };

export default function Page() {
  return <AssistPage />;
}
