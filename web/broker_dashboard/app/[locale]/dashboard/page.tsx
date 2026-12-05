import type { Metadata } from "next";

import { OverviewPage } from "@/components/broker/pages";

export const metadata: Metadata = { title: "Broker dashboard" };

export default function Page() {
  return <OverviewPage />;
}
