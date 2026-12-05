"use client";

import { useParams } from "next/navigation";

import { SupportDetailPage } from "@/components/support";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <SupportDetailPage id={id} />;
}
