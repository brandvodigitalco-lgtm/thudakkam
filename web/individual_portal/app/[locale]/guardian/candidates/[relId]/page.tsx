import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CandidateWorkspace } from "@/components/family/workspace";

export const metadata: Metadata = { title: "Candidate" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function Page({ params, searchParams }: { params: Promise<{ relId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { relId } = await params;
  const { tab } = await searchParams;
  if (!UUID.test(relId)) notFound();
  return <CandidateWorkspace relId={relId} initialTab={tab ?? "overview"} />;
}
