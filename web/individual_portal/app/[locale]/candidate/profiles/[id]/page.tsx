import type { Metadata } from "next";

import { MemberProfilePage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Member profile" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MemberProfilePage profileId={id} />;
}
