import type { Metadata } from "next";

import { ConversationPage } from "@/components/candidate/messages";

export const metadata: Metadata = { title: "Conversation" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ConversationPage id={id} />;
}
