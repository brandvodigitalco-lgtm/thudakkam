"use client";

import { useParams } from "next/navigation";

import { ProfileDetailPage } from "@/components/profile-review";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <ProfileDetailPage id={id} />;
}
