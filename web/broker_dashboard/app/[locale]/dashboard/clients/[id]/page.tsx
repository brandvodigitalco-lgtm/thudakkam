import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ClientWorkspace } from "@/components/broker/client-workspace";

export const metadata: Metadata = { title: "Client" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab } = await searchParams;
  if (!UUID.test(id)) notFound();
  return <ClientWorkspace clientId={id} initialTab={tab ?? "overview"} />;
}
