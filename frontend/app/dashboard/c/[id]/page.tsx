"use client";
import { ChatApp } from "../../../components/ChatApp";

export default function ConversationPage({ params }: { params: { id: string } }) {
  return <ChatApp conversationId={params.id} />;
}
