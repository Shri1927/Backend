-- One business table. Source/audit/scheduler state stays in existing tables.
INSERT INTO public.sif_data_sources(source_code,display_name,source_type,base_url,enabled) VALUES
 ('LOCAL_NFO_FIXTURE','Local synthetic NFO fixtures — not actual fund information','MANUAL','https://example.com/nfos/',true),
 ('AMFI_SIF_NFO','AMFI India SIF NFO','WEB','https://www.amfiindia.com/sif/new-fund-offer',false)
ON CONFLICT(source_code) DO NOTHING;

CREATE TABLE public.sif_nfo_offers (
 nfo_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source_code VARCHAR(50) NOT NULL REFERENCES public.sif_data_sources(source_code),
 source_offer_key TEXT NOT NULL CHECK(length(source_offer_key) BETWEEN 1 AND 200),
 amfi_scheme_id TEXT, amfi_sif_id TEXT,
 investment_strategy TEXT NOT NULL CHECK(length(btrim(investment_strategy))>0),
 sif_name TEXT NOT NULL CHECK(length(btrim(sif_name))>0),
 investment_objective TEXT, investment_strategy_type TEXT, investment_strategy_category TEXT,
 launch_date DATE, earliest_closure_date DATE, offer_closure_date DATE, load_details TEXT,
 offer_price NUMERIC(24,6) CHECK(offer_price>=0 AND offer_price< 'Infinity'::numeric),
 minimum_subscription_amount NUMERIC(24,6) CHECK(minimum_subscription_amount>=0 AND minimum_subscription_amount<'Infinity'::numeric),
 website_url TEXT, scheme_information_document_url TEXT,
 content_sha256 TEXT NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),
 raw_fields JSONB NOT NULL CHECK(jsonb_typeof(raw_fields)='object'),
 field_presence JSONB NOT NULL CHECK(jsonb_typeof(field_presence)='object'),
 is_listed BOOLEAN NOT NULL DEFAULT true,
 first_seen_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 last_seen_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 last_changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), unlisted_at TIMESTAMPTZ,
 first_seen_run_id BIGINT NOT NULL REFERENCES public.sif_ingestion_runs(run_id),
 last_seen_run_id BIGINT NOT NULL REFERENCES public.sif_ingestion_runs(run_id),
 last_changed_run_id BIGINT NOT NULL REFERENCES public.sif_ingestion_runs(run_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(source_code,source_offer_key),
 CHECK(earliest_closure_date IS NULL OR launch_date IS NULL OR earliest_closure_date>=launch_date),
 CHECK(offer_closure_date IS NULL OR launch_date IS NULL OR offer_closure_date>=launch_date),
 CHECK(offer_closure_date IS NULL OR earliest_closure_date IS NULL OR offer_closure_date>=earliest_closure_date),
 CHECK(is_listed = (unlisted_at IS NULL))
);
CREATE INDEX sif_nfo_listing_launch_idx ON public.sif_nfo_offers(is_listed,launch_date DESC NULLS LAST,nfo_id DESC);
CREATE INDEX sif_nfo_launch_idx ON public.sif_nfo_offers(launch_date DESC NULLS LAST,nfo_id DESC);
CREATE INDEX sif_nfo_closure_idx ON public.sif_nfo_offers(offer_closure_date) WHERE offer_closure_date IS NOT NULL;
CREATE INDEX sif_nfo_first_run_idx ON public.sif_nfo_offers(first_seen_run_id);
CREATE INDEX sif_nfo_last_run_idx ON public.sif_nfo_offers(last_seen_run_id);
CREATE INDEX sif_nfo_changed_run_idx ON public.sif_nfo_offers(last_changed_run_id);
ALTER TABLE public.sif_scheduler_jobs DROP CONSTRAINT sif_scheduler_jobs_job_id_check;
ALTER TABLE public.sif_scheduler_jobs ADD CONSTRAINT sif_scheduler_jobs_job_id_check CHECK(job_id IN ('nav','factsheets','benchmarks','amfi_nfo'));
ALTER TABLE public.sif_nfo_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sif_nfo_offers FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.sif_nfo_offers_nfo_id_seq FROM PUBLIC;
DO $$ DECLARE role_name TEXT; BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
   EXECUTE format('REVOKE ALL ON public.sif_nfo_offers FROM %I',role_name);
   EXECUTE format('REVOKE ALL ON SEQUENCE public.sif_nfo_offers_nfo_id_seq FROM %I',role_name);
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sif_backend') THEN
  GRANT SELECT ON public.sif_nfo_offers TO sif_backend;
  CREATE POLICY nfo_reader ON public.sif_nfo_offers FOR SELECT TO sif_backend USING(true);
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sif_ingestion') THEN
  REVOKE ALL ON public.sif_nfo_offers FROM sif_ingestion;
  GRANT SELECT,INSERT,UPDATE ON public.sif_nfo_offers TO sif_ingestion;
  GRANT USAGE ON SEQUENCE public.sif_nfo_offers_nfo_id_seq TO sif_ingestion;
  CREATE POLICY nfo_worker_read ON public.sif_nfo_offers FOR SELECT TO sif_ingestion USING(true);
  CREATE POLICY nfo_worker_insert ON public.sif_nfo_offers FOR INSERT TO sif_ingestion WITH CHECK(true);
  CREATE POLICY nfo_worker_update ON public.sif_nfo_offers FOR UPDATE TO sif_ingestion USING(true) WITH CHECK(true);
 END IF;
END $$;
