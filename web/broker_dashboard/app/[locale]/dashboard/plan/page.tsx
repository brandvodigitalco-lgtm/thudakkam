import type { Metadata } from "next";

import { PlanPage } from "@/components/broker/pages";

export const metadata: Metadata = { title: "Plan" };

export default function Page() {
  return <PlanPage />;
}
