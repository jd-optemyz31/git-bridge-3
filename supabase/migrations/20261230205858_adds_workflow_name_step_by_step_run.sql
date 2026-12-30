ALTER TABLE public.blast_jobs
  ADD COLUMN IF NOT EXISTS workflow_name text,
  ADD COLUMN IF NOT EXISTS workflow_id text,
  ADD COLUMN IF NOT EXISTS state jsonb,
  ADD COLUMN IF NOT EXISTS logs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.blast_analyses ALTER COLUMN reply_tag SET DEFAULT '';