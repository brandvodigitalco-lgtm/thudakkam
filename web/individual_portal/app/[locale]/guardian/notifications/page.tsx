import type { Metadata } from "next";

import { GuardianNotifications } from "@/components/family/guardian";

export const metadata: Metadata = { title: "Notifications" };

export default function Page() {
  return <GuardianNotifications />;
}
