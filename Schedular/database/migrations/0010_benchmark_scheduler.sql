-- Extend the durable job registry; retain all existing states, grants and RLS.
ALTER TABLE public.sif_scheduler_jobs DROP CONSTRAINT sif_scheduler_jobs_job_id_check;
ALTER TABLE public.sif_scheduler_jobs ADD CONSTRAINT sif_scheduler_jobs_job_id_check
    CHECK (job_id IN ('factsheets','nav','benchmarks'));

-- Dedicated workers can import verified benchmark closes without broader grants.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sif_ingestion') THEN
    GRANT SELECT,UPDATE ON public.app_benchmarks TO sif_ingestion;
    GRANT SELECT,INSERT,UPDATE ON public.app_benchmark_history TO sif_ingestion;
  END IF;
END $$;
