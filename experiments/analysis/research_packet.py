#!/usr/bin/env python3
"""Build a paper folder from the newest full raw runs.

Reads only experiments/results/raw. Every number in the packet is copied or
aggregated from those CSVs. Gas is one receipt or one debug_traceCall, not a
sample mean. Timing percentiles are nearest-rank over phase=trial rows.
"""

from __future__ import annotations

import csv
import math
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "experiments" / "results" / "raw"
PAPER = ROOT / "experiments" / "results" / "paper"
FIGURES = ROOT / "experiments" / "results" / "figures"
QYZYLORDA = timezone(timedelta(hours=5))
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


def die(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(2)


def require_raw(path: Path) -> Path:
    resolved = path.resolve()
    if resolved.parent != RAW.resolve():
        die(f"Refusing {resolved}: the packet reads only results/raw.")
    if not resolved.is_file():
        die(f"Missing raw file {resolved}")
    return resolved


def read_csv(path: Path) -> list[dict[str, str]]:
    with require_raw(path).open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows:
        die(f"{path.name} is empty")
    return rows


def write_csv(path: Path, rows: list[dict[str, object]], fieldnames: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {path}")


def find_run(prefix: str, extra: str = "") -> Path | None:
    chosen: list[tuple[int, Path]] = []
    for path in RAW.glob(f"{prefix}-*{extra}.csv"):
        body = path.name[len(prefix) + 1 : -len(".csv")]
        if extra:
            if not body.endswith(extra):
                continue
            body = body[: -len(extra)]
        if body.isdigit():
            chosen.append((int(body), path))
    if not chosen:
        return None
    return max(chosen)[1]


def run_csv(prefix: str, extra: str = "") -> Path:
    found = find_run(prefix, extra)
    if found is None:
        die(f"No raw file matches {prefix}-<timestamp>{extra}.csv")
    return found


def nearest_rank(values: list[float], percent: float) -> float:
    ordered = sorted(values)
    rank = math.ceil(percent / 100 * len(ordered))
    return ordered[min(len(ordered), max(1, rank)) - 1]


def local_time(iso: str) -> str:
    recorded = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return recorded.astimezone(QYZYLORDA).strftime("%Y-%m-%d %I:%M %p") + " Qyzylorda (UTC+5)"


def one(rows: list[dict[str, str]], label: str) -> dict[str, str]:
    if len(rows) != 1:
        die(f"Expected one row for {label}, found {len(rows)}")
    return rows[0]


def meta_time(run_id: str) -> str:
    path = require_raw(RAW / f"{run_id}-metadata.json")
    import json

    payload = json.loads(path.read_text())
    return str(payload.get("createdAt", ""))


def scope_of(row: dict[str, str]) -> str:
    if row["items_verified"] == "0":
        return "no_items"
    if row["items_verified"] == row["artifact_count"]:
        return "all_items"
    return "subset"


def main() -> int:
    cost_path = run_csv("cost-full")
    cost_rows = read_csv(cost_path)
    cost_id = cost_rows[0]["run_id"]
    cost_commit = cost_rows[0]["git_commit"]
    deployment = read_csv(RAW / f"{cost_id}-deployment.csv")
    verification_path = run_csv("research-full", "-verification")
    research_id = verification_path.name[: -len("-verification.csv")]
    verification = read_csv(verification_path)
    samples = read_csv(RAW / f"{research_id}-timing-samples.csv")
    correctness = read_csv(RAW / f"{research_id}-correctness.csv")
    size_rows = read_csv(RAW / f"{research_id}-size-sweep.csv")
    research_commit = verification[0]["git_commit"]
    storage_path = find_run("storage-full")
    if storage_path is None:
        storage_path = run_csv("storage-smoke")
        storage_note = "smoke suite only; video and the multi-megabyte sizes were not measured"
    else:
        storage_note = "full suite"
    storage_rows = read_csv(storage_path)
    storage_id = storage_rows[0]["run_id"]
    storage_commit = storage_rows[0]["git_commit"]
    storage_items = read_csv(RAW / f"{storage_id}-items.csv")

    submits = [
        row
        for row in cost_rows
        if row["scenario"] == "accept" and row["function_name"] == "submit" and row["tx_success"] == "true"
    ]
    submit_out = []
    for row in sorted(submits, key=lambda item: (int(item["artifact_count"]), item["strategy"])):
        submit_out.append(
            {
                "run_id": cost_id,
                "git_commit": cost_commit,
                "strategy": row["strategy"],
                "artifact_count": int(row["artifact_count"]),
                "gas_used": int(row["gas_used"]),
                "calldata_bytes": int(row["calldata_bytes"]),
                "calldata_zero_bytes": int(row["calldata_zero_bytes"]),
                "evidence_storage_slots_written": int(row["evidence_storage_slots_written"]),
                "artifact_bytes": int(row["artifact_bytes"]),
                "source": "one mined submitDelivery receipt",
            }
        )
    seen_submit = {(row["strategy"], row["artifact_count"]) for row in submit_out}
    if len(seen_submit) != len(submit_out):
        die("Duplicate accept submit rows")

    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in cost_rows:
        grouped[row["lifecycle_id"]].append(row)
    lifecycle_out = []
    for lifecycle_id, group in grouped.items():
        phase_gas = {phase: 0 for phase in PHASES}
        total = 0
        successful = 0
        for row in group:
            if row["tx_success"] != "true":
                continue
            successful += 1
            gas = int(row["gas_used"])
            total += gas
            phase = row["function_name"]
            if phase not in phase_gas:
                die(f"Unknown function_name {phase}")
            phase_gas[phase] += gas
        first = group[0]
        lifecycle_out.append(
            {
                "run_id": cost_id,
                "git_commit": cost_commit,
                "strategy": first["strategy"],
                "scenario": first["scenario"],
                "artifact_count": int(first["artifact_count"]),
                "lifecycle_id": lifecycle_id,
                "successful_txs": successful,
                "lifecycle_gas": total,
                **{f"{phase}_gas": phase_gas[phase] for phase in PHASES},
            }
        )
    lifecycle_out.sort(key=lambda row: (row["scenario"], row["artifact_count"], row["strategy"]))

    deployment_out = [
        {
            "run_id": cost_id,
            "git_commit": cost_commit,
            "transaction_type": row["transaction_type"],
            "contract_name": row["contract_name"],
            "gas_used": int(row["gas_used"]),
            "bytecode_bytes": int(row["bytecode_bytes"]) if row["bytecode_bytes"] else 0,
        }
        for row in deployment
    ]

    canonical = [
        row
        for row in verification
        if row["dataset"] == "canonical"
        and row["artifact_bytes"] == "32"
        and row["evidence_mix"] == "all-file"
        and row["delivery_version"] == "1"
        and row["tamper_type"] == "none"
        and row["verification_mode"] == "onchain_call"
    ]
    gas_out = []
    counts = sorted({int(row["artifact_count"]) for row in canonical})
    for count in counts:
        for strategy in ("individual-hash", "merkle-root"):
            chosen = [
                row
                for row in canonical
                if row["strategy"] == strategy and int(row["artifact_count"]) == count and row["item_index"] != ""
            ]
            indexes = [int(row["item_index"]) for row in chosen]
            if sorted(indexes) != list(range(count)) or any(row["verification_gas"] == "" for row in chosen):
                die(f"Incomplete on-chain verification rows for {strategy} n={count}")
            gas_out.append(
                {
                    "run_id": research_id,
                    "git_commit": research_commit,
                    "strategy": strategy,
                    "artifact_count": count,
                    "items_verified": count,
                    "verification_gas": sum(int(row["verification_gas"]) for row in chosen),
                    "calls": len(chosen),
                    "source": "sum of one debug_traceCall per item; not a paid transaction",
                }
            )
        manifest = [
            row
            for row in canonical
            if row["strategy"] == "manifest-hash"
            and int(row["artifact_count"]) == count
            and row["items_verified"] == str(count)
        ]
        row = one(manifest, f"manifest-hash n={count}")
        if row["verification_gas"] == "":
            die(f"Manifest verification gas missing at n={count}")
        gas_out.append(
            {
                "run_id": research_id,
                "git_commit": research_commit,
                "strategy": "manifest-hash",
                "artifact_count": count,
                "items_verified": count,
                "verification_gas": int(row["verification_gas"]),
                "calls": 1,
                "source": "one debug_traceCall of the manifest hash; not a paid transaction",
            }
        )

    proof_out = []
    offchain = [
        row
        for row in verification
        if row["dataset"] == "canonical"
        and row["artifact_bytes"] == "32"
        and row["evidence_mix"] == "all-file"
        and row["delivery_version"] == "1"
        and row["tamper_type"] == "none"
        and row["verification_mode"] == "offchain"
        and row["proof_bytes"] != ""
    ]
    for count in counts:
        for strategy in ("individual-hash", "manifest-hash", "merkle-root"):
            first = one(
                [
                    row
                    for row in offchain
                    if row["strategy"] == strategy and int(row["artifact_count"]) == count and row["items_verified"] == "1"
                ],
                f"proof first {strategy} n={count}",
            )
            whole = one(
                [
                    row
                    for row in offchain
                    if row["strategy"] == strategy and int(row["artifact_count"]) == count and row["items_verified"] == str(count)
                ],
                f"proof all {strategy} n={count}",
            )
            proof_out.append(
                {
                    "run_id": research_id,
                    "git_commit": research_commit,
                    "strategy": strategy,
                    "artifact_count": count,
                    "first_item_proof_bytes": int(first["proof_bytes"]),
                    "all_items_proof_bytes": int(whole["proof_bytes"]),
                    "proof_depth": int(whole["proof_depth"]) if whole["proof_depth"] else 0,
                    "manifest_bytes": int(whole["manifest_bytes"]),
                }
            )

    trial_groups: dict[tuple[str, ...], list[float]] = defaultdict(list)
    for row in samples:
        if row["phase"] != "trial" or row["artifact_bytes"] != "32" or row["evidence_mix"] != "all-file":
            continue
        if row["operation"] == "content_hash":
            if row["items_verified"] != row["artifact_count"]:
                continue
        elif row["items_verified"] != row["artifact_count"] or row["case_name"] not in {"valid", "modified", "missing_artifact"}:
            continue
        if row["operation"] == "proof_generation" and row["case_name"] != "valid":
            continue
        key = (row["strategy"], row["artifact_count"], row["operation"], row["case_name"], row["items_verified"])
        trial_groups[key].append(float(row["elapsed_ms"]))
    timing_out = []
    for key, values in sorted(trial_groups.items(), key=lambda item: (int(item[0][1]), item[0][0], item[0][2], item[0][3])):
        if len(values) < 30:
            die(f"Fewer than 30 timing trials for {key}")
        timing_out.append(
            {
                "run_id": research_id,
                "git_commit": research_commit,
                "strategy": key[0],
                "artifact_count": int(key[1]),
                "artifact_bytes": 32,
                "evidence_mix": "all-file",
                "operation": key[2],
                "case_name": key[3],
                "items_verified": int(key[4]),
                "sample_count": len(values),
                "median_ms": f"{nearest_rank(values, 50):.4f}",
                "p95_ms": f"{nearest_rank(values, 95):.4f}",
                "percentile": "nearest-rank of phase=trial; warmup excluded",
            }
        )

    size_out = []
    for row in size_rows:
        if row["function_name"] != "submit" or row["tx_success"] != "true":
            continue
        size_out.append(
            {
                "run_id": research_id,
                "git_commit": research_commit,
                "strategy": row["strategy"],
                "artifact_count": int(row["artifact_count"]),
                "artifact_bytes": int(row["artifact_bytes"]),
                "evidence_mix": row["evidence_mix"],
                "gas_used": int(row["gas_used"]),
                "calldata_bytes": int(row["calldata_bytes"]),
                "calldata_zero_bytes": int(row["calldata_zero_bytes"]),
                "source": "one mined submitDelivery receipt",
            }
        )
    size_key = {(row["strategy"], row["artifact_count"], row["artifact_bytes"], row["evidence_mix"]) for row in size_out}
    if len(size_key) != len(size_out):
        die("Duplicate size-sweep submit rows")

    correctness_out = [
        {
            "run_id": research_id,
            "git_commit": research_commit,
            "scenario_id": row["scenario_id"],
            "strategy": row["strategy"],
            "artifact_count": int(row["artifact_count"]),
            "expected_final_state": row["expected_final_state"],
            "actual_final_state": row["actual_final_state"],
            "expected_payer_amount": row["expected_payer_amount"],
            "actual_payer_amount": row["actual_payer_amount"],
            "expected_provider_amount": row["expected_provider_amount"],
            "actual_provider_amount": row["actual_provider_amount"],
            "rejected_as_expected": row["rejected_as_expected"],
            "pass": row["pass"],
            "false_accept": row["false_accept"],
            "false_reject": row["false_reject"],
        }
        for row in correctness
    ]

    verdict_groups: dict[tuple[str, ...], list[dict[str, str]]] = defaultdict(list)
    for row in verification:
        if row["dataset"] != "canonical" or row["artifact_bytes"] != "32" or row["evidence_mix"] != "all-file" or row["delivery_version"] != "1":
            continue
        verdict_groups[(row["strategy"], row["verification_mode"], row["tamper_type"], scope_of(row))].append(row)
    verdict_out = []
    for key, group in sorted(verdict_groups.items()):
        signatures: dict[tuple[str, ...], list[dict[str, str]]] = defaultdict(list)
        for row in group:
            signatures[(row["integrity_verdict"], row["availability_verdict"], row["actual_class"], row["result"], row["false_accept"], row["false_reject"], row["note"])].append(row)
        for signature, members in sorted(signatures.items()):
            counts_covered = sorted({int(row["artifact_count"]) for row in members})
            verdict_out.append(
                {
                    "run_id": research_id,
                    "git_commit": research_commit,
                    "strategy": key[0],
                    "verification_mode": key[1],
                    "tamper_type": key[2],
                    "check_scope": key[3],
                    "artifact_counts": " ".join(str(count) for count in counts_covered),
                    "row_count": len(members),
                    "integrity_verdict": signature[0],
                    "availability_verdict": signature[1],
                    "actual_class": signature[2],
                    "result": signature[3],
                    "false_accept": signature[4],
                    "false_reject": signature[5],
                    "note": signature[6],
                }
            )

    byte_groups: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for row in storage_rows:
        if row["phase"] == "trial":
            byte_groups[(row["strategy"], row["bundle_id"])].append(row)
    storage_bytes = []
    storage_time = []
    for key, group in sorted(byte_groups.items()):
        if len(group) < 30:
            die(f"Fewer than 30 storage trials for {key}")
        first = group[0]
        for column in ("stored_bytes_artifacts", "stored_bytes_manifest", "stored_bytes_proofs", "export_package_bytes"):
            if any(row[column] != first[column] for row in group):
                die(f"{column} changed across trials for {key}")
        if any(row["retrieval_success"] != "true" or row["import_verify_ok"] != "true" for row in group):
            die(f"Storage retrieval or import failed for {key}")
        storage_bytes.append(
            {
                "run_id": storage_id,
                "git_commit": storage_commit,
                "suite": "smoke" if "smoke" in storage_id else "full",
                "strategy": key[0],
                "bundle_id": key[1],
                "artifact_count": int(first["artifact_count"]),
                "stored_bytes_artifacts": int(first["stored_bytes_artifacts"]),
                "stored_bytes_manifest": int(first["stored_bytes_manifest"]),
                "stored_bytes_proofs": int(first["stored_bytes_proofs"]),
                "export_package_bytes": int(first["export_package_bytes"]),
                "retrieval_failure_type": first["retrieval_failure_type"],
                "synthetic": first["synthetic"],
                "source": "stat size after fsync; salts are inside the manifest",
            }
        )
        storage_time.append(
            {
                "run_id": storage_id,
                "git_commit": storage_commit,
                "suite": "smoke" if "smoke" in storage_id else "full",
                "strategy": key[0],
                "bundle_id": key[1],
                "artifact_count": int(first["artifact_count"]),
                "sample_count": len(group),
                "upload_median_ms": f"{nearest_rank([float(row['upload_ms']) for row in group], 50):.4f}",
                "upload_p95_ms": f"{nearest_rank([float(row['upload_ms']) for row in group], 95):.4f}",
                "retrieval_median_ms": f"{nearest_rank([float(row['retrieval_ms']) for row in group], 50):.4f}",
                "retrieval_p95_ms": f"{nearest_rank([float(row['retrieval_ms']) for row in group], 95):.4f}",
                "package_build_median_ms": f"{nearest_rank([float(row['package_build_ms']) for row in group], 50):.4f}",
                "package_build_p95_ms": f"{nearest_rank([float(row['package_build_ms']) for row in group], 95):.4f}",
                "import_verify_median_ms": f"{nearest_rank([float(row['import_verify_ms']) for row in group], 50):.4f}",
                "import_verify_p95_ms": f"{nearest_rank([float(row['import_verify_ms']) for row in group], 95):.4f}",
                "percentile": "nearest-rank of phase=trial; warmup excluded",
            }
        )
    item_out = [
        {
            "run_id": storage_id,
            "git_commit": storage_commit,
            "bundle_id": row["bundle_id"],
            "item_index": int(row["item_index"]),
            "evidence_type": row["evidence_type"],
            "file_size_bytes": int(row["file_size_bytes"]),
            "content_hash_ms": row["content_hash_ms"],
            "content_hash_samples": 1,
            "synthetic": row["synthetic"],
        }
        for row in storage_items
    ]

    tables = {
        "submit-gas.csv": (
            submit_out,
            ["run_id", "git_commit", "strategy", "artifact_count", "gas_used", "calldata_bytes", "calldata_zero_bytes", "evidence_storage_slots_written", "artifact_bytes", "source"],
        ),
        "lifecycle-gas.csv": (
            lifecycle_out,
            ["run_id", "git_commit", "strategy", "scenario", "artifact_count", "lifecycle_id", "successful_txs", "lifecycle_gas", *[f"{phase}_gas" for phase in PHASES]],
        ),
        "deployment-gas.csv": (
            deployment_out,
            ["run_id", "git_commit", "transaction_type", "contract_name", "gas_used", "bytecode_bytes"],
        ),
        "verification-gas.csv": (
            gas_out,
            ["run_id", "git_commit", "strategy", "artifact_count", "items_verified", "verification_gas", "calls", "source"],
        ),
        "proof-bytes.csv": (
            proof_out,
            ["run_id", "git_commit", "strategy", "artifact_count", "first_item_proof_bytes", "all_items_proof_bytes", "proof_depth", "manifest_bytes"],
        ),
        "timing.csv": (
            timing_out,
            ["run_id", "git_commit", "strategy", "artifact_count", "artifact_bytes", "evidence_mix", "operation", "case_name", "items_verified", "sample_count", "median_ms", "p95_ms", "percentile"],
        ),
        "size-sweep-submit.csv": (
            size_out,
            ["run_id", "git_commit", "strategy", "artifact_count", "artifact_bytes", "evidence_mix", "gas_used", "calldata_bytes", "calldata_zero_bytes", "source"],
        ),
        "correctness.csv": (
            correctness_out,
            ["run_id", "git_commit", "scenario_id", "strategy", "artifact_count", "expected_final_state", "actual_final_state", "expected_payer_amount", "actual_payer_amount", "expected_provider_amount", "actual_provider_amount", "rejected_as_expected", "pass", "false_accept", "false_reject"],
        ),
        "verdicts.csv": (
            verdict_out,
            ["run_id", "git_commit", "strategy", "verification_mode", "tamper_type", "check_scope", "artifact_counts", "row_count", "integrity_verdict", "availability_verdict", "actual_class", "result", "false_accept", "false_reject", "note"],
        ),
        "storage-bytes.csv": (
            storage_bytes,
            ["run_id", "git_commit", "suite", "strategy", "bundle_id", "artifact_count", "stored_bytes_artifacts", "stored_bytes_manifest", "stored_bytes_proofs", "export_package_bytes", "retrieval_failure_type", "synthetic", "source"],
        ),
        "storage-time.csv": (
            storage_time,
            ["run_id", "git_commit", "suite", "strategy", "bundle_id", "artifact_count", "sample_count", "upload_median_ms", "upload_p95_ms", "retrieval_median_ms", "retrieval_p95_ms", "package_build_median_ms", "package_build_p95_ms", "import_verify_median_ms", "import_verify_p95_ms", "percentile"],
        ),
        "storage-items.csv": (
            item_out,
            ["run_id", "git_commit", "bundle_id", "item_index", "evidence_type", "file_size_bytes", "content_hash_ms", "content_hash_samples", "synthetic"],
        ),
    }
    PAPER.mkdir(parents=True, exist_ok=True)
    for name, (rows, fields) in tables.items():
        write_csv(PAPER / name, rows, fields)

    def gas_at(strategy: str, count: int) -> int:
        return int(one([row for row in submit_out if row["strategy"] == strategy and row["artifact_count"] == count], f"{strategy} {count}")["gas_used"])

    def life_at(strategy: str, count: int) -> int:
        matches = [row for row in lifecycle_out if row["scenario"] == "accept" and row["strategy"] == strategy and row["artifact_count"] == count]
        return int(one(matches, f"accept {strategy} {count}")["lifecycle_gas"])

    def verify_at(strategy: str, count: int) -> int:
        return int(one([row for row in gas_out if row["strategy"] == strategy and row["artifact_count"] == count], f"verify {strategy} {count}")["verification_gas"])

    def timing_at(strategy: str, count: int, operation: str) -> str:
        row = one(
            [item for item in timing_out if item["strategy"] == strategy and item["artifact_count"] == count and item["operation"] == operation and item["case_name"] == "valid"],
            f"timing {strategy} {count} {operation}",
        )
        return f"{row['median_ms']} (p95 {row['p95_ms']}, n={row['sample_count']})"

    cost_when = local_time(meta_time(cost_id))
    research_when = local_time(meta_time(research_id))
    storage_when = local_time(meta_time(storage_id))
    figure_names = [
        f"{cost_id}-submit-gas-vs-count.png",
        f"{cost_id}-accept-lifecycle-gas-vs-count.png",
        f"{research_id}-verification-gas-vs-count.png",
        f"{research_id}-proof-bytes-item0.png",
        f"{research_id}-proof-bytes-all-items.png",
        f"{research_id}-verification-time-vs-count.png",
        f"{research_id}-submit-gas-vs-bytes.png",
        f"{research_id}-correctness.png",
    ]
    figure_lines = []
    for name in figure_names:
        path = FIGURES / name
        figure_lines.append(f"- `{path.relative_to(ROOT)}`" if path.is_file() else f"- `{name}` is not in figures yet")

    passed = sum(1 for row in correctness_out if row["pass"] == "true")
    readme = f"""# EvidenceBound paper packet

Use this folder for the paper. It is rebuilt from `experiments/results/raw` by `pnpm experiment:paper`. Edit the raw CSVs only by rerunning a measurement, then run that command again.

These measurements show commitment cost, integrity checks, and off-chain storage cost. They do not show work quality, authorship, ownership, or when a file was first created.

## Open these tables

| Question | File |
| --- | --- |
| Submit gas by strategy and artifact count | `submit-gas.csv` |
| Whole lifecycle gas, including accept, dispute, cancel, and timeout | `lifecycle-gas.csv` |
| Contract deployment gas and bytecode size | `deployment-gas.csv` |
| On-chain verification gas for every item | `verification-gas.csv` |
| Proof bytes and manifest bytes | `proof-bytes.csv` |
| Off-chain hash, proof, and verification time | `timing.csv` |
| Submit gas against file size and file-versus-reference mix | `size-sweep-submit.csv` |
| Settlement and rejected-call outcomes | `correctness.csv` |
| Integrity and availability verdicts by tamper | `verdicts.csv` |
| Off-chain bytes actually stored | `storage-bytes.csv` |
| Upload, retrieval, package, and import time | `storage-time.csv` |
| Synthetic evidence types and one content-hash time per item | `storage-items.csv` |

## Runs used

| Measurement | Run | Recorded | Commit |
| --- | --- | --- | --- |
| On-chain gas | `{cost_id}` | {cost_when} | `{cost_commit[:7]}` |
| Verification, timing, size, correctness | `{research_id}` | {research_when} | `{research_commit[:7]}` |
| Off-chain storage | `{storage_id}` | {storage_when} | `{storage_commit[:7]}` |

Storage coverage: {storage_note}.

The working tree was dirty when these runs were recorded, so the commit names the last commit and does not contain every experiment file.

## Measured points

Accept-path `submitDelivery` receipt gas for 32-byte files. Manifest-hash does not prove on-chain item inclusion.

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | {gas_at("individual-hash", 1)} | {gas_at("manifest-hash", 1)} | {gas_at("merkle-root", 1)} |
| 10 | {gas_at("individual-hash", 10)} | {gas_at("manifest-hash", 10)} | {gas_at("merkle-root", 10)} |
| 100 | {gas_at("individual-hash", 100)} | {gas_at("manifest-hash", 100)} | {gas_at("merkle-root", 100)} |

Accept lifecycle, the sum of the mined receipts on that path:

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | {life_at("individual-hash", 1)} | {life_at("manifest-hash", 1)} | {life_at("merkle-root", 1)} |
| 100 | {life_at("individual-hash", 100)} | {life_at("manifest-hash", 100)} | {life_at("merkle-root", 100)} |

On-chain verification gas is `debug_traceCall` gas. It is not a paid transaction. Individual-hash and Merkle-root are the sum of one call per item. Manifest-hash is one call.

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | {verify_at("individual-hash", 1)} | {verify_at("manifest-hash", 1)} | {verify_at("merkle-root", 1)} |
| 100 | {verify_at("individual-hash", 100)} | {verify_at("manifest-hash", 100)} | {verify_at("merkle-root", 100)} |

Off-chain time at 100 artifacts, 32-byte files, all items checked, nearest-rank median in milliseconds:

| Operation | Individual-hash | Manifest-hash | Merkle-root |
| --- | --- | --- | --- |
| Proof generation | {timing_at("individual-hash", 100, "proof_generation")} | {timing_at("manifest-hash", 100, "proof_generation")} | {timing_at("merkle-root", 100, "proof_generation")} |
| Verification | {timing_at("individual-hash", 100, "verification")} | {timing_at("manifest-hash", 100, "verification")} | {timing_at("merkle-root", 100, "verification")} |

Content hashing is shared across strategies: {timing_at("shared", 100, "content_hash")}.

Correctness rows with `pass=true`: {passed} of {len(correctness_out)}.

## How to read the verdict file

`verdicts.csv` keeps `integrity_verdict` and `actual_class` as separate columns. A missing file is `unknown` for integrity. `check_scope` is `all_items` when every item was checked, `subset` when only the first items were checked, and `no_items` when the check had no item to read. Manifest-hash cannot see one modified file on chain, so that on-chain row is `not_verifiable`.

## Figures already drawn from these runs

{chr(10).join(figure_lines)}

## Leave these out of the paper

- Any `*-smoke-*` cost or research file. The full run of that measurement is already in this folder.
- `experiments/results/latest.json` and `latest.csv`. Those belong to the earlier lifecycle suite.
- `experiments/results/derived/` and `experiments/results/figures/` as data sources. The figures are illustrations of the raw runs named above.
- Hand-edited numbers. Regenerate this folder instead.
"""
    readme_path = PAPER / "README.md"
    readme_path.write_text(readme)
    print(f"Wrote {readme_path}")
    print(f"Packet rows: submit {len(submit_out)}, lifecycle {len(lifecycle_out)}, verification {len(gas_out)}, timing {len(timing_out)}, verdicts {len(verdict_out)}, storage {len(storage_bytes)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
