import type { Metadata } from "next";

import { DiscoverPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Discover" };

export default function Page() {
  return <DiscoverPage />;
}
