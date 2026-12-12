import type { Metadata } from "next";

import { ProfileViewsPage } from "@/components/candidate/matchmaking";

export const metadata: Metadata = { title: "Profile views" };

export default function Page() {
  return <ProfileViewsPage />;
}
