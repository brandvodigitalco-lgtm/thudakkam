import type { Metadata } from "next";

import { HomePage } from "@/components/candidate/home";

export const metadata: Metadata = { title: "Home" };

export default function Page() {
  return <HomePage />;
}
