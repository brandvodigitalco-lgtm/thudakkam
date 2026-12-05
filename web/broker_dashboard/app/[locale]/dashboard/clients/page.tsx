import type { Metadata } from "next";

import { ClientsPage } from "@/components/broker/pages";

export const metadata: Metadata = { title: "Clients" };

export default function Page() {
  return <ClientsPage />;
}
