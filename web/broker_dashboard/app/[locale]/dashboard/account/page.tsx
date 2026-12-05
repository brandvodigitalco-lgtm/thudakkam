import type { Metadata } from "next";

import { AccountPage } from "@/components/broker/pages";

export const metadata: Metadata = { title: "Account" };

export default function Page() {
  return <AccountPage />;
}
