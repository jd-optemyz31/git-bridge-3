// Blast Analyzer — side-table storage for bulky run data. Server-only.
// Messages and per-contact results live in their own tables so the job's
// progress record stays small and every save is quick.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlastReply } from "./blast-core.server";
import type { SlimMessage } from "./blast-job-shared.server";

export type BlastJobStore = {
  saveMessages: (messages: SlimMessage[]) => Promise<void>;
  loadMessages: (contactIds: string[]) => Promise<Record<string, SlimMessage[]>>;
  saveReplies: (replies: BlastReply[]) => Promise<void>;
  loadReplies: () => Promise<BlastReply[]>;
  clearMessages: () => Promise<void>;
};

const CHUNK = 500;

export function createJobStore(supabase: SupabaseClient<any>, jobId: string): BlastJobStore {
  const db = supabase as any;
  return {
    async saveMessages(messages) {
      for (let i = 0; i < messages.length; i += CHUNK) {
        const rows = messages.slice(i, i + CHUNK).map((m, j) => ({
          job_id: jobId,
          contact_id: m.contactId,
          message_id: m.id || `${m.contactId}:${m.dateAdded}:${i + j}`,
          message: m,
        }));
        const { error } = await db
          .from("blast_job_messages")
          .upsert(rows, { onConflict: "job_id,message_id", ignoreDuplicates: true });
        if (error) throw new Error(`Could not save messages: ${error.message}`);
      }
    },
    async loadMessages(contactIds) {
      const out: Record<string, SlimMessage[]> = {};
      if (!contactIds.length) return out;
      for (let i = 0; i < contactIds.length; i += 50) {
        const ids = contactIds.slice(i, i + 50);
        for (let from = 0; ; from += 1000) {
          const { data, error } = await db
            .from("blast_job_messages")
            .select("contact_id, message")
            .eq("job_id", jobId)
            .in("contact_id", ids)
            .order("id", { ascending: true })
            .range(from, from + 999);
          if (error) throw new Error(`Could not load messages: ${error.message}`);
          for (const r of data ?? []) (out[r.contact_id] ||= []).push(r.message);
          if (!data || data.length < 1000) break;
        }
      }
      return out;
    },
    async saveReplies(replies) {
      for (let i = 0; i < replies.length; i += CHUNK) {
        const rows = replies.slice(i, i + CHUNK).map((r) => ({
          job_id: jobId,
          contact_id: r.contactId,
          reply: r,
        }));
        const { error } = await db
          .from("blast_job_replies")
          .upsert(rows, { onConflict: "job_id,contact_id" });
        if (error) throw new Error(`Could not save results: ${error.message}`);
      }
    },
    async loadReplies() {
      const out: BlastReply[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db
          .from("blast_job_replies")
          .select("reply")
          .eq("job_id", jobId)
          .order("id", { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(`Could not load results: ${error.message}`);
        for (const r of data ?? []) out.push(r.reply);
        if (!data || data.length < 1000) break;
      }
      return out;
    },
    async clearMessages() {
      await db.from("blast_job_messages").delete().eq("job_id", jobId);
    },
  };
}
