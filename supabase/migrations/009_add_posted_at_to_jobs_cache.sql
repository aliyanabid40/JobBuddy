-- Add posted_at column if it does not exist
ALTER TABLE public.jobs_cache 
ADD COLUMN IF NOT EXISTS posted_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

-- Notify PostgREST to reload the active schema cache
NOTIFY pgrst, 'reload schema';
