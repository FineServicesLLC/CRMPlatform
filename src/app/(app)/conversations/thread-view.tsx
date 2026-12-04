"use client";

import { useEffect, useRef } from "react";
import { markReadAction } from "./actions";

type Props = { conversationId: string; unread: boolean; messageCount: number; children: React.ReactNode };

/** Scrolls a thread to its newest message and marks it read once opened. */
export function ThreadView({ conversationId, unread, messageCount, children }: Props) {
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [conversationId, messageCount]);

  useEffect(() => {
    if (unread) void markReadAction(conversationId);
  }, [conversationId, unread]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-surface p-4" aria-label="Messages" role="log">
      {children}
      <div ref={end} />
    </div>
  );
}
