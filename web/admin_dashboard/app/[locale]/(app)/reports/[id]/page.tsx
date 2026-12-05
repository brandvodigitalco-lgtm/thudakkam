"use client";

import { useParams } from "next/navigation";

import { ReportDetailPage } from "@/components/moderation";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <ReportDetailPage id={id} />;
}
