import type { Metadata } from "next";

import { MessagesPage } from "@/components/candidate/messages";

export const metadata: Metadata = { title: "Messages" };

export default function Page() {
  return <MessagesPage />;
}
