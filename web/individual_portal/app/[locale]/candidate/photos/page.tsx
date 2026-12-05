import type { Metadata } from "next";

import { MyPhotosPage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Photos" };

export default function Page() {
  return <MyPhotosPage />;
}
