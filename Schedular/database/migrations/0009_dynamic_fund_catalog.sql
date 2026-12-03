-- Preserve existing public fund IDs while allowing verified new funds to be
-- registered beyond the original external reference list of 34 strategies.
DO $$
BEGIN
    -- Some existing deployments already lifted this historical bound. Avoid
    -- unnecessary DDL there, including when the ingestion role is not the owner.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid='public.app_performance_config'::regclass
          AND conname='app_performance_config_reference_fund_id_check'
          AND pg_get_constraintdef(oid)='CHECK ((reference_fund_id >= 1))'
    ) THEN
        ALTER TABLE public.app_performance_config
            DROP CONSTRAINT IF EXISTS app_performance_config_reference_fund_id_check;
        ALTER TABLE public.app_performance_config
            ADD CONSTRAINT app_performance_config_reference_fund_id_check
            CHECK (reference_fund_id >= 1);
    END IF;
END $$;
