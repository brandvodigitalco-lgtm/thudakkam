import type { Metadata } from "next";

import { ConnectionsPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Connections" };

export default function Page() {
  return <ConnectionsPage />;
}
