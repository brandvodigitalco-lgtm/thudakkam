import type { Metadata } from "next";

import { CandidateNotifications } from "@/components/family/candidate";

export const metadata: Metadata = { title: "Notifications" };

export default function Page() {
  return <CandidateNotifications />;
}
