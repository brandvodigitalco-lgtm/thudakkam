"use client";

import { useParams } from "next/navigation";

import { BrokerDetailPage } from "@/components/brokers";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <BrokerDetailPage id={id} />;
}
