import type { Metadata } from "next";

import { BrokersPage } from "@/components/brokers/candidate-brokers";

export const metadata: Metadata = { title: "Brokers" };

export default function Page() {
  return <BrokersPage />;
}
