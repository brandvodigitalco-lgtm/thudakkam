#!/usr/bin/env python3
"""Fail if English and Malayalam strings drift apart.

Checks:
  * backend/locale/ml/LC_MESSAGES/django.po — every message translated, not fuzzy, and the
    {placeholders} in each translation match the English source;
  * web/shared/i18n/{en,ml}.json — identical key sets and placeholders (when present);
  * mobile_app/lib/l10n/app_{en,ml}.arb — identical message keys and placeholders (when present).

Usage: python scripts/check_i18n.py   (exit code 1 on any problem)
"""

import json
import re
import sys
from pathlib import Path

from babel.messages.pofile import read_po

ROOT = Path(__file__).resolve().parent.parent
PLACEHOLDER = re.compile(r"\{(\w+)\}")
problems: list[str] = []


def placeholders(text: str) -> set[str]:
    return set(PLACEHOLDER.findall(text or ""))


def check_po(path: Path) -> int:
    with path.open("rb") as fh:
        catalog = read_po(fh, locale="ml")
    n = 0
    for message in catalog:
        if not message.id:
            continue
        n += 1
        source = message.id if isinstance(message.id, str) else message.id[0]
        target = message.string if isinstance(message.string, str) else message.string[0]
        where = f"{path.relative_to(ROOT)}: {source[:60]!r}"
        if not target:
            problems.append(f"{where} — missing Malayalam translation")
        elif message.fuzzy:
            problems.append(f"{where} — marked fuzzy")
        elif placeholders(source) != placeholders(target):
            problems.append(f"{where} — placeholders differ {placeholders(source)} vs {placeholders(target)}")
    return n


def flatten(data: dict, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    for key, value in data.items():
        full = f"{prefix}{key}"
        if isinstance(value, dict):
            out.update(flatten(value, f"{full}."))
        else:
            out[full] = str(value)
    return out


def check_pair(en_path: Path, ml_path: Path, *, arb: bool = False) -> int:
    if not en_path.exists() and not ml_path.exists():
        return 0
    if not (en_path.exists() and ml_path.exists()):
        problems.append(f"{en_path.parent.relative_to(ROOT)} — one of the language files is missing")
        return 0
    en = flatten(json.loads(en_path.read_text(encoding="utf-8")))
    ml = flatten(json.loads(ml_path.read_text(encoding="utf-8")))
    if arb:
        en = {k: v for k, v in en.items() if not k.startswith("@")}
        ml = {k: v for k, v in ml.items() if not k.startswith("@")}
    rel = ml_path.relative_to(ROOT)
    for key in sorted(en.keys() - ml.keys()):
        problems.append(f"{rel}: missing key {key}")
    for key in sorted(ml.keys() - en.keys()):
        problems.append(f"{rel}: extra key {key} (not in English)")
    for key in sorted(en.keys() & ml.keys()):
        if not ml[key].strip():
            problems.append(f"{rel}: empty value for {key}")
        elif placeholders(en[key]) != placeholders(ml[key]):
            problems.append(f"{rel}: placeholders differ for {key}")
    return len(en)


def main() -> int:
    counts = {
        "backend": check_po(ROOT / "backend/locale/ml/LC_MESSAGES/django.po"),
        "web": check_pair(ROOT / "web/shared/i18n/en.json", ROOT / "web/shared/i18n/ml.json"),
        "mobile": check_pair(
            ROOT / "mobile_app/lib/l10n/app_en.arb", ROOT / "mobile_app/lib/l10n/app_ml.arb", arb=True
        ),
    }
    for problem in problems:
        print(f"✗ {problem}")
    summary = ", ".join(f"{k}: {v} strings" for k, v in counts.items())
    print(("✗ i18n check failed — " if problems else "✓ i18n parity OK — ") + summary)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
