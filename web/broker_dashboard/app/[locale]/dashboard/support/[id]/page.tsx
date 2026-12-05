"use client";

import { useParams } from "next/navigation";

import { SupportCasePage } from "@/components/broker/pages";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <SupportCasePage id={id} />;
}
