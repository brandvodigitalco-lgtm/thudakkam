import type { Metadata } from "next";

import { Invitations } from "@/components/family/guardian";

export const metadata: Metadata = { title: "Invitations" };

export default function Page() {
  return <Invitations />;
}
