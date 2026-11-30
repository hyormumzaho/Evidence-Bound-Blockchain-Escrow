#!/usr/bin/env python3
"""Sum receipt gas from a cost-runner raw CSV into per-lifecycle totals.

Reads only experiments/results/raw. Does not invent rows. Gas totals are sums of
mined gas_used values already recorded for that lifecycle.
"""

from __future__ import annotations

import csv
import sys
from collections import defaultdict
from pathlib import Path

PHASES = (
    "create",
    "approve",
    "fund",
    "submit",
    "request_revision",
    "accept",
    "dispute",
    "settle",
    "withdraw",
    "cancel",
)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: lifecycle_totals.py <raw-cost.csv>", file=sys.stderr)
        return 2
    source = Path(sys.argv[1])
    if source.parent.name != "raw":
        print(f"Refusing {source}: analysis reads only results/raw.", file=sys.stderr)
        return 2

    with source.open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    required = {"run_id", "strategy", "scenario", "function_name", "artifact_count", "lifecycle_id", "gas_used", "tx_success"}
    missing = required - set(rows[0].keys() if rows else [])
    if missing:
        print(f"Raw file missing columns: {sorted(missing)}", file=sys.stderr)
        return 2

    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        grouped[row["lifecycle_id"]].append(row)

    derived = source.parents[1] / "derived" / f"{source.stem}-lifecycle.csv"
    derived.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "run_id",
        "git_commit",
        "strategy",
        "scenario",
        "artifact_count",
        "lifecycle_id",
        "tx_count",
        "successful_txs",
        "lifecycle_gas",
        *[f"{phase}_gas" for phase in PHASES],
    ]
    with derived.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for lifecycle_id, group in grouped.items():
            first = group[0]
            phase_gas = {phase: 0 for phase in PHASES}
            lifecycle_gas = 0
            successful = 0
            for row in group:
                if row["tx_success"] != "true":
                    continue
                successful += 1
                gas = int(row["gas_used"])
                lifecycle_gas += gas
                phase = row["function_name"]
                if phase not in phase_gas:
                    print(f"Unknown function_name {phase} in {lifecycle_id}", file=sys.stderr)
                    return 2
                phase_gas[phase] += gas
            writer.writerow(
                {
                    "run_id": first["run_id"],
                    "git_commit": first["git_commit"],
                    "strategy": first["strategy"],
                    "scenario": first["scenario"],
                    "artifact_count": first["artifact_count"],
                    "lifecycle_id": lifecycle_id,
                    "tx_count": len(group),
                    "successful_txs": successful,
                    "lifecycle_gas": lifecycle_gas,
                    **{f"{phase}_gas": phase_gas[phase] for phase in PHASES},
                }
            )
    print(f"Wrote {derived}")
    print(f"{len(grouped)} lifecycles from {len(rows)} transactions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
