import type { Metadata } from "next";

import { MyProfilePage } from "@/components/candidate/self-service";

export const metadata: Metadata = { title: "Profile" };

export default function Page() {
  return <MyProfilePage />;
}
