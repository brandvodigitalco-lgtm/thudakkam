"use client";

import { Suspense } from "react";

import { VerificationQueuePage } from "@/components/verification";

export default function Page() {
  return (
    <Suspense>
      <VerificationQueuePage />
    </Suspense>
  );
}
