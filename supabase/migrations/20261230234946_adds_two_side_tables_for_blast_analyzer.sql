CREATE TABLE public.blast_job_messages (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES public.blast_jobs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id text NOT NULL,
  message_id text NOT NULL,
  message jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, message_id)
);
CREATE INDEX blast_job_messages_job_contact_idx ON public.blast_job_messages (job_id, contact_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blast_job_messages TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.blast_job_messages_id_seq TO authenticated;
GRANT ALL ON public.blast_job_messages TO service_role;
ALTER TABLE public.blast_job_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users manage own blast job messages" ON public.blast_job_messages
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.blast_job_replies (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES public.blast_jobs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id text NOT NULL,
  reply jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, contact_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blast_job_replies TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.blast_job_replies_id_seq TO authenticated;
GRANT ALL ON public.blast_job_replies TO service_role;
ALTER TABLE public.blast_job_replies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users manage own blast job replies" ON public.blast_job_replies
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

GRANT DELETE ON public.blast_jobs TO authenticated;