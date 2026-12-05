"use client";

import { useParams } from "next/navigation";

import { MemberBillingPage } from "@/components/billing";

export default function Page() {
  const { userId } = useParams<{ userId: string }>();
  return <MemberBillingPage userId={userId} />;
}
