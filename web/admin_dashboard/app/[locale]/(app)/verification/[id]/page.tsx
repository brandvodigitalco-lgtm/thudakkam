"use client";

import { useParams } from "next/navigation";

import { VerificationDetailPage } from "@/components/verification";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <VerificationDetailPage id={id} />;
}
