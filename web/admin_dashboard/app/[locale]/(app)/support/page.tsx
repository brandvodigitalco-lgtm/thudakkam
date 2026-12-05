"use client";

import { Suspense } from "react";

import { SupportQueuePage } from "@/components/support";

export default function Page() {
  return (
    <Suspense>
      <SupportQueuePage />
    </Suspense>
  );
}
