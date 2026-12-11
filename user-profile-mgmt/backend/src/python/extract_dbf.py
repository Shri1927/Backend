import datetime
import decimal
import hashlib
import json
import os
import posixpath
import shutil
import stat
import sys
import tempfile
import zipfile

import dbfread
import pyzipper


def _fail(code: str, message: str, exit_code: int = 1) -> None:
    sys.stdout.write(json.dumps({"ok": False, "errorCode": code, "message": message}))
    sys.stdout.flush()
    sys.exit(exit_code)


def _is_unsafe_entry(info: zipfile.ZipInfo) -> bool:
    name = info.filename.replace("\\", "/")
    if not name or name.startswith("/") or (len(name) > 1 and name[1] == ":"):
        return True
    normalized = posixpath.normpath(name)
    if normalized.startswith("..") or "/../" in f"/{normalized}/":
        return True
    # Reject symlinks (Unix external_attr >> 16)
    mode = (info.external_attr >> 16) & 0o170000
    if mode == stat.S_IFLNK:
        return True
    return False


def _serialize_value(val, field_type: str):
    if val is None:
        return None
    if isinstance(val, (datetime.date, datetime.datetime)):
        return val.isoformat()[:10]
    if isinstance(val, decimal.Decimal):
        return format(val, "f")
    if isinstance(val, float):
        return format(decimal.Decimal(str(val)), "f")
    if isinstance(val, int):
        return str(val) if field_type in ("C", "M") else val
    if isinstance(val, bytes):
        return val.decode("latin1", errors="replace").strip()
    if isinstance(val, str):
        # Preserve leading zeros; trim trailing padding only
        return val.strip()
    return str(val)


def _schema_signature(fields) -> str:
    sig_str = "|".join(f"{f.name}:{f.type}:{f.length}:{f.decimal_count}" for f in fields)
    return hashlib.sha256(sig_str.encode("utf-8")).hexdigest()[:24]


def _extract_and_parse(payload: dict) -> dict:
    zip_path = payload.get("zipPath")
    password = payload.get("password") or ""
    max_bytes = int(payload.get("maxExtractedBytes") or 100 * 1024 * 1024)
    max_entries = int(payload.get("maxArchiveEntries") or 50)
    max_records = int(payload.get("maxRecordsPerFile") or 100000)

    if not zip_path or not os.path.isfile(zip_path):
        _fail("FILE_NOT_FOUND", "ZIP archive path does not exist.")

    tmpdir = tempfile.mkdtemp(prefix="sif_ingest_")
    os.chmod(tmpdir, 0o700)
    try:
        try:
            zf = pyzipper.AESZipFile(zip_path, "r")
        except zipfile.BadZipFile:
            _fail("CORRUPT_ARCHIVE", "Corrupted or invalid ZIP archive.")
        except Exception as exc:
            _fail("CORRUPT_ARCHIVE", f"Unable to open ZIP archive: {type(exc).__name__}")

        with zf:
            infos = zf.infolist()
            if len(infos) > max_entries:
                _fail("ZIP_BOMB", f"Archive contains {len(infos)} entries, exceeding limit {max_entries}.")

            total_size = 0
            dbf_targets = []
            for info in infos:
                if info.is_dir():
                    continue
                if _is_unsafe_entry(info):
                    _fail("PATH_TRAVERSAL", f"Unsafe archive entry rejected: {info.filename}")

                total_size += max(0, int(info.file_size))
                if total_size > max_bytes:
                    _fail("ZIP_BOMB", "Decompressed archive size exceeds maximum allowed limit.")

                lower_name = info.filename.lower()
                if lower_name.endswith((".exe", ".bat", ".cmd", ".sh", ".ps1", ".dll", ".js", ".vbs")):
                    _fail("UNSAFE_ENTRY", f"Executable entry rejected: {info.filename}")

                if lower_name.endswith(".dbf"):
                    dbf_targets.append(info)

            if not dbf_targets:
                _fail("NO_DBF_FOUND", "No DBF files found inside archive.")

            if password:
                zf.setpassword(password.encode("utf-8"))

            parsed_files = []
            extracted_bytes = 0

            for info in dbf_targets:
                safe_name = os.path.basename(info.filename.replace("\\", "/"))
                out_path = os.path.join(tmpdir, f"{len(parsed_files)}_{safe_name}")
                try:
                    with zf.open(info, "r") as src, open(out_path, "wb") as dst:
                        while True:
                            chunk = src.read(65536)
                            if not chunk:
                                break
                            extracted_bytes += len(chunk)
                            if extracted_bytes > max_bytes:
                                _fail("ZIP_BOMB", "Actual extracted bytes exceed limit.")
                            dst.write(chunk)
                except RuntimeError as exc:
                    msg = str(exc).lower()
                    if "password" in msg or "bad password" in msg or "encrypted" in msg:
                        _fail("WRONG_PASSWORD", "Incorrect ZIP password or encrypted entry rejected.")
                    _fail("CORRUPT_ARCHIVE", f"Archive read error: {type(exc).__name__}")
                except zipfile.BadZipFile:
                    _fail("CORRUPT_ARCHIVE", "Corrupted entry inside ZIP archive.")
                except Exception as exc:
                    msg = str(exc).lower()
                    if "password" in msg:
                        _fail("WRONG_PASSWORD", "Incorrect ZIP password.")
                    _fail("EXTRACTION_FAILED", f"Extraction failed: {type(exc).__name__}")

                try:
                    table = dbfread.DBF(
                        out_path,
                        load=False,
                        ignore_missing_memofile=True,
                        char_decode_errors="replace",
                    )
                    fields = [
                        {
                            "name": f.name,
                            "type": f.type,
                            "length": f.length,
                            "decimalCount": f.decimal_count,
                        }
                        for f in table.fields
                    ]
                    field_types = {f.name: f.type for f in table.fields}
                    records = []
                    for idx, raw_rec in enumerate(table, start=1):
                        if idx > max_records:
                            _fail("RECORD_LIMIT_EXCEEDED", f"DBF exceeds {max_records} records.")
                        row = {}
                        for k, v in raw_rec.items():
                            row[k] = _serialize_value(v, field_types.get(k, "C"))
                        records.append({"rowNumber": idx, "data": row})

                    parsed_files.append(
                        {
                            "filename": safe_name,
                            "encoding": table.encoding,
                            "schemaSignature": _schema_signature(table.fields),
                            "fields": fields,
                            "recordCount": len(records),
                            "records": records,
                        }
                    )
                except SystemExit:
                    raise
                except Exception as exc:
                    _fail("CORRUPT_DBF", f"Failed to parse DBF '{safe_name}': {type(exc).__name__}")

            return {"ok": True, "files": parsed_files}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        _fail("INVALID_INPUT", "Invalid JSON payload on stdin.")
    result = _extract_and_parse(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
