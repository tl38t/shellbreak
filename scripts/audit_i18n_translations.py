"""Run deterministic quality checks on the i18n registry translations.

This does not replace semantic proofreading. It checks every active runtime key
for missing values, conflicting duplicate rows, placeholder/markup drift, and
likely untranslated text before AI-reviewed rows are exported.

Usage:
    python scripts/audit_i18n_translations.py
    python scripts/audit_i18n_translations.py --locale ru-RU
    python scripts/audit_i18n_translations.py --require-complete
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import Counter, defaultdict

import export_i18n_runtime as exporter


LOCALES = {
    "de-DE": ("de", "de_status", "[A-Za-zÄÖÜäöüß]"),
    "ru-RU": ("ru", "ru_status", "[А-Яа-яЁё]"),
    "ja-JP": ("ja", "ja_status", "[\u3040-\u30ff\u3400-\u9fff]"),
    "ko-KR": ("ko", "ko_status", "[\uac00-\ud7af]"),
}
PLACEHOLDER_RE = re.compile(r"\{[A-Za-z][A-Za-z0-9_]*\}")
TAG_RE = re.compile(r"</?[A-Za-z][^>]*>")
TOKEN_RE = re.compile(
    r"(?:[×x]\s*)?[-+]?"
    r"(?:\d{1,3}(?:[ ,.\u00a0\u202f]\d{3})+|\d+)"
    r"(?:[.,]\d+)?\s*%?"
)


def canonical_number_tokens(text: str) -> Counter[str]:
    text = PLACEHOLDER_RE.sub(" ", text)
    # A dash between digits expresses a range in prose (11–26), not a negative value.
    text = re.sub(r"(?<=\d)[-–—](?=\d)", "/", text)
    found: Counter[str] = Counter()
    for token in TOKEN_RE.findall(text):
        value = re.sub(r"\s+", "", token)
        prefix = ""
        if value[:1] in ("×", "x"):
            prefix, value = "×", value[1:]
        suffix = "%" if value.endswith("%") else ""
        if suffix:
            value = value[:-1]
        if "," in value and "." not in value:
            parts = value.split(",")
            if len(parts) > 1 and all(len(part) == 3 for part in parts[1:]):
                value = "".join(parts)
            else:
                value = value.replace(",", ".")
        elif "." in value and "," not in value:
            parts = value.split(".")
            if len(parts) > 1 and all(len(part) == 3 for part in parts[1:]):
                value = "".join(parts)
        else:
            value = value.replace(",", "")
        found[prefix + value + suffix] += 1
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--locale", choices=("all", *LOCALES), default="all")
    parser.add_argument(
        "--require-complete",
        action="store_true",
        help="return failure unless every active runtime key is approved",
    )
    args = parser.parse_args()

    rows = exporter.read_registry(exporter.INVENTORY)
    active_keys = set(exporter.locale_rows(rows))
    selected = LOCALES if args.locale == "all" else {args.locale: LOCALES[args.locale]}
    by_key: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    for row in rows:
        key = row.get(exporter.COLUMNS["key"])
        if key in active_keys:
            by_key[str(key)].append(row)

    failed = False
    for locale, (value_name, status_name, script_pattern) in selected.items():
        value_col = exporter.COLUMNS[value_name]
        status_col = exporter.COLUMNS[status_name]
        approved = 0
        missing: list[str] = []
        placeholder_errors: list[str] = []
        markup_errors: list[str] = []
        duplicate_conflicts: list[str] = []
        number_warnings: list[str] = []
        untranslated_warnings: list[str] = []
        script_warnings: list[str] = []

        for key in sorted(active_keys):
            key_rows = by_key[key]
            candidates = [
                row for row in key_rows
                if isinstance(row.get(value_col), str) and row[value_col]
            ]
            if not candidates:
                missing.append(key)
                continue

            values = {str(row[value_col]) for row in candidates}
            if len(values) > 1:
                duplicate_conflicts.append(key)
            candidate = next(
                (str(row[value_col]) for row in candidates if row.get(status_col) == "已校对"),
                str(candidates[0][value_col]),
            )
            if any(row.get(status_col) == "已校对" for row in candidates):
                approved += 1

            sources = [str(row.get(exporter.COLUMNS["en"]) or "") for row in key_rows]
            sources = [source for source in sources if source]
            source = sources[0] if sources else ""
            source_placeholders = Counter(PLACEHOLDER_RE.findall(source))
            target_placeholders = Counter(PLACEHOLDER_RE.findall(candidate))
            if source_placeholders != target_placeholders:
                placeholder_errors.append(key)
            if Counter(TAG_RE.findall(source)) != Counter(TAG_RE.findall(candidate)):
                markup_errors.append(key)
            if canonical_number_tokens(source) != canonical_number_tokens(candidate):
                number_warnings.append(key)
            if source.strip() and candidate.strip().casefold() == source.strip().casefold():
                untranslated_warnings.append(key)
            if re.search(r"[A-Za-z]", candidate) and not re.search(script_pattern, candidate):
                if len(re.sub(r"[^A-Za-z]", "", candidate)) >= 8:
                    script_warnings.append(key)

        print(
            f"{locale}: approved {approved}/{len(active_keys)}, missing {len(missing)}, "
            f"placeholder errors {len(placeholder_errors)}, markup errors {len(markup_errors)}, "
            f"duplicate conflicts {len(duplicate_conflicts)}"
        )
        if number_warnings:
            print(f"  NUMBER_REVIEW ({len(number_warnings)}): {', '.join(number_warnings[:30])}")
        if untranslated_warnings:
            print(f"  UNTRANSLATED ({len(untranslated_warnings)}): {', '.join(untranslated_warnings[:30])}")
        if script_warnings:
            print(f"  SCRIPT_REVIEW ({len(script_warnings)}): {', '.join(script_warnings[:30])}")
        if missing or placeholder_errors or markup_errors or duplicate_conflicts:
            failed = True
            for label, keys in (
                ("MISSING", missing),
                ("PLACEHOLDER_ERROR", placeholder_errors),
                ("MARKUP_ERROR", markup_errors),
                ("DUPLICATE_CONFLICT", duplicate_conflicts),
            ):
                if keys:
                    print(f"  {label}: {', '.join(keys[:30])}")
        if args.require_complete and approved != len(active_keys):
            failed = True

    return 2 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
