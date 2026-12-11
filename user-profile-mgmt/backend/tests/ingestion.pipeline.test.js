import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { extractDbfFromZip } from '../src/modules/ingestion/extractor.bridge.js';
import {
  mapDbfRecord,
  verifyMappingCompatibility,
} from '../src/modules/ingestion/mapper.service.js';
import { validateMappedRecord } from '../src/modules/ingestion/validator.service.js';
import { classifyInvestmentScheme } from '../src/modules/ingestion/classifier.service.js';
import { getClientInvestmentsSummary, listClientTransactions } from '../src/modules/investments/investments.service.js';
import { prisma } from '../src/config/database.js';

function makeSyntheticAesZip({
  password = 'TestZipSecret!2026',
  entryName = 'cams_sif_txns.dbf',
  records = [
    {
      PAN: 'ABCDE1234F',
      INV_NAME: 'Test Investor',
      FOLIO: '0012345678',
      AMC: '0042',
      AMC_NAME: 'SBI Mutual Fund',
      SCHEME: '00991',
      SCHEME_NAME: 'Magnum Hybrid Long-Short Fund',
      TRXN_REF: 'TXN0001',
      TRXN_TYPE: 'PURCHASE',
      TDATE: '20261201',
      AMOUNT: '1000000.1234',
      UNITS: '95238.106990',
      NAV: '10.500000',
    },
  ],
  paddingBytes = 0,
} = {}) {
  const pyCode = `
import io, json, struct, sys
import pyzipper

cfg = json.loads(sys.stdin.read())
records = cfg['records']
fields = [
    ('PAN', b'C', 10, 0),
    ('INV_NAME', b'C', 30, 0),
    ('FOLIO', b'C', 15, 0),
    ('AMC', b'C', 10, 0),
    ('AMC_NAME', b'C', 30, 0),
    ('SCHEME', b'C', 10, 0),
    ('SCHEME_NAME', b'C', 40, 0),
    ('TRXN_REF', b'C', 15, 0),
    ('TRXN_TYPE', b'C', 15, 0),
    ('TDATE', b'D', 8, 0),
    ('AMOUNT', b'N', 18, 4),
    ('UNITS', b'N', 18, 6),
    ('NAV', b'N', 12, 6),
]
rec_len = 1 + sum(f[2] for f in fields)
header_len = 32 + len(fields) * 32 + 1
header = struct.pack('<BBBBIHH20x', 3, 26, 12, 10, len(records), header_len, rec_len)
field_defs = b''.join(
    struct.pack('<11sc4xBB14x', name.encode('ascii').ljust(11, b'\\x00'), ftype, flen, fdec)
    for name, ftype, flen, fdec in fields
)
dbf = bytearray(header + field_defs + b'\\r')
for r in records:
    dbf.append(0x20)
    for name, ftype, flen, _ in fields:
        val = str(r.get(name, '')).encode('ascii')
        if ftype == b'N':
            dbf.extend(val.rjust(flen, b' '))
        else:
            dbf.extend(val.ljust(flen, b' '))
dbf.append(0x1A)
if cfg['paddingBytes'] > 0:
    dbf.extend(b' ' * cfg['paddingBytes'])

buf = io.BytesIO()
with pyzipper.AESZipFile(buf, 'w', compression=pyzipper.ZIP_DEFLATED, encryption=pyzipper.WZ_AES) as zf:
    zf.setpassword(cfg['password'].encode('utf-8'))
    zf.writestr(cfg['entryName'], bytes(dbf))
sys.stdout.buffer.write(buf.getvalue())
`;

  return execFileSync('python', ['-c', pyCode], {
    input: JSON.stringify({ password, entryName, records, paddingBytes }),
    maxBuffer: 10 * 1024 * 1024,
  });
}

describe('Automated Gmail & DBF Ingestion Pipeline', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('decrypts AES-256 ZIP, parses DBF, preserves leading zeros and exact decimals', async () => {
    const zipBuffer = makeSyntheticAesZip();
    const res = await extractDbfFromZip({
      zipBuffer,
      password: 'TestZipSecret!2026',
    });

    expect(res.ok).toBe(true);
    expect(res.files).toHaveLength(1);
    const file = res.files[0];
    expect(file.filename).toBe('cams_sif_txns.dbf');
    expect(file.recordCount).toBe(1);
    expect(file.records[0].data.FOLIO).toBe('0012345678');
    expect(file.records[0].data.AMC).toBe('0042');
    expect(file.records[0].data.AMOUNT).toBe('1000000.1234');
    expect(file.records[0].data.UNITS).toBe('95238.10699');
  });

  it('rejects wrong ZIP password cleanly without crashing', async () => {
    const zipBuffer = makeSyntheticAesZip({ password: 'CorrectPassword123' });
    const res = await extractDbfFromZip({
      zipBuffer,
      password: 'WrongPassword999',
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('WRONG_PASSWORD');
  });

  it('blocks ZIP path traversal entries', async () => {
    const zipBuffer = makeSyntheticAesZip({ entryName: '../../evil.dbf' });
    const res = await extractDbfFromZip({
      zipBuffer,
      password: 'TestZipSecret!2026',
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('PATH_TRAVERSAL');
  });

  it('enforces ZIP bomb decompressed byte limits', async () => {
    const zipBuffer = makeSyntheticAesZip({ paddingBytes: 5000 });
    const res = await extractDbfFromZip({
      zipBuffer,
      password: 'TestZipSecret!2026',
      maxExtractedBytes: 256,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('ZIP_BOMB');
  });

  it('maps, validates reversals, detects schema mismatch, and classifies SIF vs Regular MF vs Unknown', () => {
    const profile = {
      version: 1,
      dbfColumnSignature: ['PAN', 'FOLIO', 'AMC', 'SCHEME', 'TRXN_REF', 'TRXN_TYPE', 'TDATE', 'AMOUNT', 'UNITS'],
      fieldMappings: {
        investor_pan: 'PAN',
        investor_name: 'INV_NAME',
        folio_number: 'FOLIO',
        amc_code: 'AMC',
        amc_name: 'AMC_NAME',
        scheme_code: 'SCHEME',
        scheme_name: 'SCHEME_NAME',
        transaction_reference: 'TRXN_REF',
        transaction_type: 'TRXN_TYPE',
        transaction_date: 'TDATE',
        transaction_amount: 'AMOUNT',
        transaction_units: 'UNITS',
        transaction_nav: 'NAV',
      },
      requiredFields: ['investor_pan', 'folio_number', 'amc_code', 'scheme_code', 'transaction_reference', 'transaction_date', 'transaction_amount', 'transaction_units'],
    };

    const badSchema = verifyMappingCompatibility({ fields: [{ name: 'OTHER_COL' }] }, profile);
    expect(badSchema.ok).toBe(false);

    const mapped = mapDbfRecord(
      {
        PAN: 'abcde1234f',
        INV_NAME: 'Test Investor',
        FOLIO: '0012345678',
        AMC: '0042',
        AMC_NAME: 'SBI Mutual Fund',
        SCHEME: '00991',
        SCHEME_NAME: 'Magnum Hybrid Long-Short Fund',
        TRXN_REF: 'REV-001',
        TRXN_TYPE: 'REVERSAL',
        TDATE: '2026-12-01',
        AMOUNT: '-100000.5000',
        UNITS: '-9523.809500',
        NAV: '10.500000',
      },
      profile,
    );

    const validation = validateMappedRecord(mapped, profile);
    expect(validation.valid).toBe(true);
    expect(validation.record.isReversal).toBe(true);
    expect(validation.record.amount).toBe('-100000.5000');

    const catalog = [
      { slug: 'magnum-hybrid-ls', directSchemeCode: '00991', name: 'Magnum Hybrid Long-Short Fund' },
    ];

    expect(classifyInvestmentScheme(validation.record, catalog).category).toBe('SIF');
    expect(
      classifyInvestmentScheme(
        { ...validation.record, scheme_code: 'REG01', scheme_name: 'SBI Bluechip', investment_category: 'MUTUAL_FUND' },
        catalog,
      ).category,
    ).toBe('MUTUAL_FUND');
    expect(
      classifyInvestmentScheme(
        { ...validation.record, scheme_code: 'UNKNOWN99', scheme_name: 'Mystery Scheme', investment_category: 'SIF' },
        catalog,
      ).category,
    ).toBe('UNKNOWN');
  });

  it('enforces ownershipVerified gate and prevents cross-user data leakage', async () => {
    const findFoliosSpy = vi.spyOn(prisma.investmentFolio, 'findMany');
    // Unverified PAN-matched folio MUST NOT appear in client summary
    findFoliosSpy.mockResolvedValueOnce([]);

    const unverifiedSummary = await getClientInvestmentsSummary({
      userId: 'user-a',
      applicationId: 'app-1',
    });
    expect(findFoliosSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-a',
          ownershipVerified: true,
        }),
      }),
    );
    expect(unverifiedSummary.hasVerifiedInvestments).toBe(false);
    expect(unverifiedSummary.folioCount).toBe(0);

    // Cross-user isolation on transactions query
    const countSpy = vi.spyOn(prisma.investmentTransaction, 'count').mockResolvedValueOnce(0);
    const findTxnsSpy = vi.spyOn(prisma.investmentTransaction, 'findMany').mockResolvedValueOnce([]);

    const userBTxns = await listClientTransactions({
      userId: 'user-b',
      applicationId: 'app-1',
    });
    expect(countSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          folio: expect.objectContaining({
            userId: 'user-b',
            ownershipVerified: true,
          }),
        }),
      }),
    );
    expect(findTxnsSpy).toHaveBeenCalled();
    expect(userBTxns.data).toHaveLength(0);
  });
});
