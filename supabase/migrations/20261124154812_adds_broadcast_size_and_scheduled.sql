ALTER TABLE public.blast_analyses
  ADD COLUMN IF NOT EXISTS broadcast_size integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scheduled_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.blast_reply_classifications
  ADD COLUMN IF NOT EXISTS scheduled_service boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_reply_date text;