from dataclasses import dataclass
from typing import Any

FIELDS = ('investment_strategy', 'sif_name', 'investment_objective',
          'investment_strategy_type', 'investment_strategy_category', 'launch_date',
          'earliest_closure_date', 'offer_closure_date', 'load_details', 'offer_price',
          'minimum_subscription_amount', 'website_url', 'scheme_information_document_url')
DATE_FIELDS = FIELDS[5:8]
AMOUNT_FIELDS = FIELDS[9:11]
URL_FIELDS = FIELDS[11:13]

@dataclass(frozen=True)
class SourceIdentity:
    offer_key: str
    scheme_id: str | None = None
    sif_id: str | None = None

@dataclass(frozen=True)
class RawNfoRecord:
    identity: SourceIdentity
    fields: dict[str, Any]

@dataclass(frozen=True)
class NormalizedNfoRecord:
    identity: SourceIdentity
    fields: dict[str, Any]
    raw_fields: dict[str, Any]
    field_presence: dict[str, str]
    content_sha256: str

@dataclass(frozen=True)
class SourceSnapshot:
    records: tuple[RawNfoRecord, ...]
    complete: bool
    verified_empty: bool
    expected_count: int
    identity_contract: str
    base_url: str

@dataclass(frozen=True)
class ValidationIssue:
    code: str
    field: str | None = None
    offer_key: str | None = None

class NfoValidationError(ValueError):
    def __init__(self, code, field=None, offer_key=None):
        self.issue = ValidationIssue(code, field, offer_key)
        super().__init__(code)  # Never echo untrusted source text/URLs in logs.

@dataclass(frozen=True)
class ExecutionResult:
    status: str
    run_id: int | None = None
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    unlisted: int = 0
    error_code: str | None = None
    exit_code: int = 0
