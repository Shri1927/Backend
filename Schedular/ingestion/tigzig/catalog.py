"""Register verified source funds for the UI without a fixed fund allowlist.

Run in the same transaction as ingestion. Existing public performance IDs stay
stable; new funds receive IDs above the reserved legacy reference range.
"""
import json

import psycopg
from psycopg.types.json import Jsonb

from database.migrate import verify_target
from .config import DatabaseConfig
from .fund_mapping import (
    MATCHER_VERSION, SIF360_REFERENCE_FUND_NAMES, _load_schemes,
    classify_schemes, slugify, source_fund_name,
)

CATALOG_VERSION = 'source-catalog-regular-growth-v1'


def reconcile_catalog(connection: psycopg.Connection) -> dict:
    verify_target(connection)
    connection.execute('SELECT pg_advisory_xact_lock(%s, %s)', (861943, 6))
    # Queue the conditional upserts together rather than waiting for one network
    # round trip per scheme; the caller still owns the atomic transaction.
    with connection.pipeline():
        return _reconcile_catalog(connection)


def _reconcile_catalog(connection: psycopg.Connection) -> dict:
    groups, reviews = classify_schemes(_load_schemes(connection))
    existing = dict(connection.execute(
        'SELECT slug,fund_id FROM public.app_funds'
    ).fetchall())
    performance_ids = dict(connection.execute(
        'SELECT fund_id,reference_fund_id FROM public.app_performance_config'
    ).fetchall())
    ticker_orders = dict(connection.execute(
        'SELECT fund_id,display_order FROM public.app_ticker_config'
    ).fetchall())
    reserved = {slugify(name): reference for reference, name in SIF360_REFERENCE_FUND_NAMES.items()}
    next_reference = max([34, *performance_ids.values()]) + 1
    next_order = max([0, *ticker_orders.values()]) + 1
    catalogue = []
    for members in sorted(groups.values(), key=lambda group: min(s.scheme_code for s in group)):
        name = source_fund_name(members[0])
        slug = slugify(name)
        fund_id = existing.get(slug)
        if fund_id is None:
            fund_id = connection.execute('''
                INSERT INTO public.app_funds(canonical_name,slug,status)
                VALUES (%s,%s,'active') RETURNING fund_id
            ''', (name, slug)).fetchone()[0]
            existing[slug] = fund_id
        catalogue.append((fund_id, slug, members))

    # Historical manual mappings can point at a scheme from a different fund.
    # Release only their dependent config rows, then recreate those rows with
    # their original IDs below, all inside this transaction.
    desired = {(s.source, s.scheme_code): fund_id
               for fund_id, _, members in catalogue for s in members}
    mappings = connection.execute(
        'SELECT source,scheme_code,fund_id FROM public.app_tigzig_fund_mapping'
    ).fetchall()
    for source, code, fund_id in mappings:
        if (source, code) in desired and desired[(source, code)] != fund_id:
            connection.execute('''DELETE FROM public.app_performance_config
                WHERE preferred_source=%s AND preferred_scheme_code=%s''', (source, code))
            connection.execute('''DELETE FROM public.app_ticker_config
                WHERE preferred_source=%s AND preferred_scheme_code=%s''', (source, code))

    registered = []
    for fund_id, slug, members in catalogue:
        for scheme in members:
            evidence = {
                'matcher_version': MATCHER_VERSION, 'amc': scheme.amc_name,
                'scheme_name': scheme.scheme_name, 'category_sub': scheme.category_sub,
                'plan': scheme.scheme_plan, 'option': scheme.scheme_option,
                'verified_identifiers': list(scheme.isins),
            }
            connection.execute('''
                INSERT INTO public.app_tigzig_fund_mapping(
                    fund_id,source,scheme_code,verification_method,verification_evidence,
                    verified_by,verified_at)
                VALUES (%s,%s,%s,%s,%s,%s,now())
                ON CONFLICT (source,scheme_code) DO UPDATE SET
                    fund_id=excluded.fund_id,verification_method=excluded.verification_method,
                    verification_evidence=excluded.verification_evidence,
                    verified_by=excluded.verified_by,verified_at=now(),updated_at=now()
                WHERE (app_tigzig_fund_mapping.fund_id,app_tigzig_fund_mapping.verification_evidence)
                    IS DISTINCT FROM (excluded.fund_id,excluded.verification_evidence)
            ''', (fund_id, scheme.source, scheme.scheme_code, MATCHER_VERSION,
                  Jsonb(evidence), CATALOG_VERSION))
            connection.execute('''UPDATE public.app_tigzig_mapping_reviews
                SET status='resolved',reviewed_by=%s,reviewed_at=now(),updated_at=now()
                WHERE source=%s AND scheme_code=%s AND status='pending'
            ''', (CATALOG_VERSION, scheme.source, scheme.scheme_code))

        regular = [s for s in members if (s.scheme_plan, s.scheme_option) == ('Regular', 'Growth')]
        if len(regular) != 1:
            # Ambiguous or missing public plan selections require review.
            continue
        selected = regular[0]
        reference = performance_ids.get(fund_id)
        if reference is None:
            reference = reserved.get(slug)
            if reference is None:
                reference = next_reference
                next_reference += 1
            performance_ids[fund_id] = reference
        evidence = Jsonb({
            'mapping_version': CATALOG_VERSION, 'scheme_name': selected.scheme_name,
            'plan': 'Regular', 'option': 'Growth',
            'verified_identifiers': list(selected.isins),
        })
        connection.execute('''
            INSERT INTO public.app_performance_config(
                reference_fund_id,fund_id,preferred_source,preferred_scheme_code,
                mapping_confidence,selection_verified,selection_evidence,verified_by,verified_at)
            VALUES (%s,%s,%s,%s,'high',true,%s,%s,now())
            ON CONFLICT (fund_id) DO UPDATE SET
                preferred_source=excluded.preferred_source,preferred_scheme_code=excluded.preferred_scheme_code,
                mapping_confidence='high',selection_verified=true,selection_evidence=excluded.selection_evidence,
                verified_by=excluded.verified_by,verified_at=now(),updated_at=now()
            WHERE (app_performance_config.preferred_source,app_performance_config.preferred_scheme_code,
                app_performance_config.selection_verified,app_performance_config.selection_evidence)
                IS DISTINCT FROM (excluded.preferred_source,excluded.preferred_scheme_code,
                excluded.selection_verified,excluded.selection_evidence)
        ''', (reference, fund_id, selected.source, selected.scheme_code, evidence, CATALOG_VERSION))
        order = ticker_orders.get(fund_id)
        if order is None:
            order = next_order
            next_order += 1
        connection.execute('''
            INSERT INTO public.app_ticker_config(
                fund_id,preferred_source,preferred_scheme_code,display_order,is_visible,
                selection_verified,selection_evidence,verified_by,verified_at)
            VALUES (%s,%s,%s,%s,true,true,%s,%s,now())
            ON CONFLICT (fund_id) DO UPDATE SET
                preferred_source=excluded.preferred_source,preferred_scheme_code=excluded.preferred_scheme_code,
                selection_verified=true,selection_evidence=excluded.selection_evidence,
                verified_by=excluded.verified_by,verified_at=now(),updated_at=now()
            WHERE (app_ticker_config.preferred_source,app_ticker_config.preferred_scheme_code,
                app_ticker_config.selection_verified,app_ticker_config.selection_evidence)
                IS DISTINCT FROM (excluded.preferred_source,excluded.preferred_scheme_code,
                excluded.selection_verified,excluded.selection_evidence)
        ''', (fund_id, selected.source, selected.scheme_code, order, evidence, CATALOG_VERSION))
        registered.append({'slug': slug, 'id': reference, 'scheme_code': selected.scheme_code})
    return {'funds': registered, 'review_candidates': len(reviews)}


def main():
    with psycopg.connect(**DatabaseConfig.from_env().connection_kwargs()) as connection:
        result = reconcile_catalog(connection)
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
