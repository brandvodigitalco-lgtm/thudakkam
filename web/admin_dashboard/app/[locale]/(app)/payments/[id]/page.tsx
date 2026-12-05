"use client";

import { useParams } from "next/navigation";

import { PaymentDetailPage } from "@/components/billing";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <PaymentDetailPage id={id} />;
}
