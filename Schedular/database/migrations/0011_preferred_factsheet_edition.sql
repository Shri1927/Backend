-- A deliberately selected source edition must survive scheduled ingestion of
-- newer PDFs. Keep their reports and observations; only publication selection
-- changes. NULL retains the normal newest-primary-report behavior.
SELECT pg_advisory_xact_lock(hashtextextended('VB-SIF:FACTSHEETS',0));

ALTER TABLE public.sif_strategies
    ADD COLUMN preferred_factsheet_sha256 VARCHAR(64)
    CHECK (preferred_factsheet_sha256 ~ '^[0-9a-f]{64}$');

CREATE FUNCTION public.enforce_sif_preferred_factsheet()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
    preferred_hash TEXT;
    strategy_amc BIGINT;
BEGIN
    SELECT st.preferred_factsheet_sha256, st.amc_id
      INTO preferred_hash, strategy_amc
      FROM public.sif_strategies st
     WHERE st.strategy_id = NEW.strategy_id;
    IF preferred_hash IS NOT NULL THEN
        NEW.is_primary := NEW.section_key = 'MAIN'
            AND NEW.plan_edition = 'COMBINED'
            AND NEW.validation_status IN ('PASSED', 'WARNING')
            AND EXISTS (
                SELECT 1 FROM public.sif_factsheet_documents d
                 WHERE d.document_id = NEW.document_id
                   AND d.amc_id = strategy_amc
                   AND d.official_only IS TRUE
                   AND d.sha256 = preferred_hash
            );
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_sif_preferred_factsheet() FROM PUBLIC;

CREATE TRIGGER sif_preferred_factsheet_selection
BEFORE INSERT OR UPDATE ON public.sif_factsheet_reports
FOR EACH ROW EXECUTE FUNCTION public.enforce_sif_preferred_factsheet();

-- Requested source: September 2026 publication, portfolio as of 31 August 2026.
-- This is the verified PDF hash already recorded in official_sources.json.
UPDATE public.sif_strategies st
   SET preferred_factsheet_sha256 =
       '0af1f7153a907753f8200eceb3e4fee538df36a6b546b010e68f587df2abb6be',
       updated_at = NOW()
  FROM public.sif_amcs amc
 WHERE st.amc_id = amc.amc_id
   AND amc.amc_name = 'Mirae Asset Mutual Fund'
   AND st.slug = 'platinum-hybrid-long-short-fund';

-- Re-evaluate the existing editions atomically using the same rule that will
-- protect them from workers running either the old or the new application.
UPDATE public.sif_factsheet_reports r
   SET is_primary = r.is_primary
  FROM public.sif_strategies st
 WHERE st.strategy_id = r.strategy_id
   AND st.preferred_factsheet_sha256 IS NOT NULL;
