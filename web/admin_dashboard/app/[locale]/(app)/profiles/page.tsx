"use client";

import { Suspense } from "react";

import { ProfileQueuePage } from "@/components/profile-review";

export default function Page() {
  return (
    <Suspense>
      <ProfileQueuePage />
    </Suspense>
  );
}
