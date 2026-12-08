from psycopg.types.json import Jsonb
from .models import FIELDS, NfoValidationError

LOCK_NAME = 'sifguru:nfo-source-publication:v1'
DATASET = 'sif_nfo_offers'

class NfoRepository:
    def __init__(self, connection): self.connection = connection
    def acquire(self):
        return self.connection.execute('SELECT pg_try_advisory_lock(hashtextextended(%s,0))',(LOCK_NAME,)).fetchone()[0]
    def release(self): self.connection.execute('SELECT pg_advisory_unlock(hashtextextended(%s,0))',(LOCK_NAME,))
    def begin_run(self, source_code, mode, trigger, identity_contract='fixture-offer-v1'):
        with self.connection.transaction():
            # Owning the independent source lock proves prior RUNNING attempts lost
            # their connection. Do not overwrite any terminal successful audit.
            self.connection.execute("""UPDATE public.sif_ingestion_runs SET status='CANCELLED',finished_at=clock_timestamp(),
                error_summary='INTERRUPTED_PREVIOUS_EXECUTION',metadata=metadata || '{"recovered":true}'::jsonb
                WHERE dataset=%s AND source_code=%s AND status='RUNNING'""",(DATASET,source_code))
            return self.connection.execute("""INSERT INTO public.sif_ingestion_runs(source_code,dataset,metadata)
                VALUES (%s,%s,%s) RETURNING run_id""",(source_code,DATASET,Jsonb({'source_mode':mode,'synthetic':mode=='fixture',
                'trigger':trigger,'identity_contract':identity_contract,'complete':False}))).fetchone()[0]
    def publish(self, source_code, run_id, records, duration_ms, check_deadline=lambda:None, before_commit=lambda:None):
        counts = {'inserted':0,'updated':0,'unchanged':0,'unlisted':0}
        keys = [x.identity.offer_key for x in records]
        with self.connection.transaction():
            for record in records:
                check_deadline()
                identity = record.identity
                previous = self.connection.execute('''SELECT nfo_id,content_sha256,amfi_scheme_id,amfi_sif_id,is_listed
                    FROM public.sif_nfo_offers WHERE source_code=%s AND source_offer_key=%s FOR UPDATE''',
                    (source_code,identity.offer_key)).fetchone()
                if previous:
                    for old,new in zip(previous[2:4],(identity.scheme_id,identity.sif_id)):
                        if old is not None and new != old: raise NfoValidationError('CONFLICTING_SOURCE_IDENTITY',offer_key=identity.offer_key)
                    changed = previous[1] != record.content_sha256 or not previous[4] or tuple(previous[2:4]) != (identity.scheme_id,identity.sif_id)
                    counts['updated' if changed else 'unchanged'] += 1
                    if changed:
                        assignments = ','.join(f'{name}=%s' for name in FIELDS)
                        self.connection.execute(f'''UPDATE public.sif_nfo_offers SET {assignments},amfi_scheme_id=%s,amfi_sif_id=%s,
                            content_sha256=%s,raw_fields=%s,field_presence=%s,is_listed=true,unlisted_at=NULL,
                            last_seen_at=clock_timestamp(),last_changed_at=clock_timestamp(),updated_at=clock_timestamp(),
                            last_seen_run_id=%s,last_changed_run_id=%s WHERE nfo_id=%s''',
                            tuple(record.fields[x] for x in FIELDS)+(identity.scheme_id,identity.sif_id,record.content_sha256,
                            Jsonb(record.raw_fields),Jsonb(record.field_presence),run_id,run_id,previous[0]))
                    else:
                        self.connection.execute('''UPDATE public.sif_nfo_offers SET last_seen_at=clock_timestamp(),updated_at=clock_timestamp(),
                            last_seen_run_id=%s,raw_fields=%s,field_presence=%s WHERE nfo_id=%s''',
                            (run_id,Jsonb(record.raw_fields),Jsonb(record.field_presence),previous[0]))
                else:
                    columns = ('source_code','source_offer_key','amfi_scheme_id','amfi_sif_id')+FIELDS+('content_sha256','raw_fields','field_presence','first_seen_run_id','last_seen_run_id','last_changed_run_id')
                    values = (source_code,identity.offer_key,identity.scheme_id,identity.sif_id)+tuple(record.fields[x] for x in FIELDS)+(record.content_sha256,Jsonb(record.raw_fields),Jsonb(record.field_presence),run_id,run_id,run_id)
                    self.connection.execute(f"INSERT INTO public.sif_nfo_offers({','.join(columns)}) VALUES ({','.join(['%s']*len(values))})",values)
                    counts['inserted'] += 1
            check_deadline()
            counts['unlisted'] = self.connection.execute('''UPDATE public.sif_nfo_offers SET is_listed=false,unlisted_at=clock_timestamp(),
                last_changed_at=clock_timestamp(),updated_at=clock_timestamp(),last_changed_run_id=%s
                WHERE source_code=%s AND is_listed AND NOT(source_offer_key=ANY(%s::text[]))''',(run_id,source_code,keys)).rowcount
            self.connection.execute("""UPDATE public.sif_ingestion_runs SET status='SUCCEEDED',finished_at=clock_timestamp(),
                fetched_count=%s,inserted_count=%s,updated_count=%s,metadata=metadata || %s WHERE run_id=%s AND status='RUNNING'""",
                (len(records),counts['inserted'],counts['updated'],Jsonb({'complete':True,'duration_ms':duration_ms,**counts}),run_id))
            before_commit(); check_deadline()
        return counts
    def fail(self, source_code, run_id, code, issue, duration_ms, fetched_count=0):
        with self.connection.transaction():
            if issue:
                self.connection.execute('''INSERT INTO public.sif_ingestion_rejections(run_id,source_code,source_row_key,
                    entity_kind,error_code,error_message,raw_row) VALUES (%s,%s,%s,'NFO',%s,%s,%s)''',
                    (run_id,source_code,issue.offer_key,issue.code,'NFO field validation failed',Jsonb({'field':issue.field})))
            self.connection.execute("""UPDATE public.sif_ingestion_runs SET status='FAILED',finished_at=clock_timestamp(),
                rejected_count=%s,error_summary=%s,metadata=metadata || %s,fetched_count=%s WHERE run_id=%s AND status='RUNNING'""",
                (1 if issue else 0,code,Jsonb({'complete':False,'duration_ms':duration_ms}),fetched_count,run_id))
