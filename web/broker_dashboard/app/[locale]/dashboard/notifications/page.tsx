import type { Metadata } from "next";

import { NotificationsPage } from "@/components/broker/pages";

export const metadata: Metadata = { title: "Notifications" };

export default function Page() {
  return <NotificationsPage />;
}
