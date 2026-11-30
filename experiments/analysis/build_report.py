#!/usr/bin/env python3
"""Summarize research raw CSVs and write figures.

Reads only experiments/results/raw. Percentiles are nearest-rank values of stored
trial samples. Warmup samples stay in the raw file and are excluded here.
Gas figures use receipt gas or one debug_traceCall observation. They are not
confidence intervals.
"""

from __future__ import annotations

import argparse
import csv
import math
import sys
from collections import defaultdict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

COLORS = {
    "individual-hash": "#b45309",
    "manifest-hash": "#0f766e",
    "merkle-root": "#1d4ed8",
    "shared": "#4b5563",
}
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


def require_raw(path: Path) -> Path:
    resolved = path.resolve()
    if resolved.parent.name != "raw":
        print(f"Refusing {resolved}: analysis reads only results/raw.", file=sys.stderr)
        return Path()
    return resolved


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="") as handle:
        return list(csv.DictReader(handle))


def nearest_rank(values: list[float], percent: float) -> float:
    ordered = sorted(values)
    rank = math.ceil(percent / 100 * len(ordered))
    return ordered[min(len(ordered), max(1, rank)) - 1]


def short_commit(value: str) -> str:
    return value[:7] if value else "unknown"


def label(run_id: str, commit: str, dirty: str) -> str:
    state = "dirty" if dirty == "true" else "clean"
    return f"{run_id}  {short_commit(commit)}  {state}"


def save(fig: plt.Figure, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path, dpi=140)
    plt.close(fig)
    print(f"Wrote {path}")


def write_csv(path: Path, rows: list[dict[str, object]], fieldnames: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    print(f"Wrote {path}")


def submit_rows(cost_rows: list[dict[str, str]]) -> list[dict[str, str]]:
    return [
        row
        for row in cost_rows
        if row["scenario"] == "accept" and row["function_name"] == "submit" and row["tx_success"] == "true"
    ]


def lifecycle_totals(cost_rows: list[dict[str, str]], scenario: str) -> list[dict[str, object]]:
    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in cost_rows:
        if row["scenario"] == scenario:
            grouped[row["lifecycle_id"]].append(row)
    totals = []
    for lifecycle_id, group in grouped.items():
        gas = 0
        for row in group:
            if row["tx_success"] != "true":
                continue
            if row["function_name"] not in PHASES:
                raise SystemExit(f"Unknown function_name {row['function_name']}")
            gas += int(row["gas_used"])
        first = group[0]
        totals.append(
            {
                "strategy": first["strategy"],
                "artifact_count": int(first["artifact_count"]),
                "lifecycle_gas": gas,
                "lifecycle_id": lifecycle_id,
            }
        )
    return totals


def plot_lines(title: str, xlabel: str, ylabel: str, series: dict[str, list[tuple[float, float]]], path: Path) -> None:
    fig, ax = plt.subplots(figsize=(8.2, 5.0))
    for name, points in series.items():
        points = sorted(points)
        ax.plot(
            [point[0] for point in points],
            [point[1] for point in points],
            marker="o",
            color=COLORS.get(name, "#111827"),
            label=name,
        )
    ax.set_title(title)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    ax.legend()
    ax.grid(True, axis="y", linewidth=0.4, alpha=0.6)
    fig.tight_layout()
    save(fig, path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cost", type=Path, required=True)
    parser.add_argument("--verification", type=Path, required=True)
    parser.add_argument("--samples", type=Path, required=True)
    parser.add_argument("--correctness", type=Path, required=True)
    parser.add_argument("--size", type=Path, required=True)
    args = parser.parse_args()
    paths = [require_raw(path) for path in (args.cost, args.verification, args.samples, args.correctness, args.size)]
    if any(path == Path() for path in paths):
        return 2
    cost_path, verification_path, sample_path, correctness_path, size_path = paths
    cost_rows = read_csv(cost_path)
    verification = read_csv(verification_path)
    samples = read_csv(sample_path)
    correctness = read_csv(correctness_path)
    size_rows = read_csv(size_path)
    if not verification:
        print("Verification CSV is empty.", file=sys.stderr)
        return 2

    research_id = verification[0]["run_id"]
    research_commit = verification[0]["git_commit"]
    research_dirty = verification[0]["dirty_flag"]
    cost_id = cost_rows[0]["run_id"]
    cost_commit = cost_rows[0]["git_commit"]
    cost_dirty = cost_rows[0]["dirty_flag"]
    derived = verification_path.parents[1] / "derived"
    figures = verification_path.parents[1] / "figures"
    caption = label(research_id, research_commit, research_dirty)
    cost_caption = label(cost_id, cost_commit, cost_dirty)

    submits = submit_rows(cost_rows)
    submit_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for row in submits:
        submit_series[row["strategy"]].append((int(row["artifact_count"]), int(row["gas_used"])))
    plot_lines(
        f"Submit receipt gas\n{cost_caption}",
        "Artifact count",
        "submitDelivery gas",
        submit_series,
        figures / f"{cost_id}-submit-gas-vs-count.png",
    )

    accept_totals = [row for row in lifecycle_totals(cost_rows, "accept")]
    life_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for row in accept_totals:
        life_series[str(row["strategy"])].append((int(row["artifact_count"]), int(row["lifecycle_gas"])))
    plot_lines(
        f"Accept lifecycle receipt gas\n{cost_caption}",
        "Artifact count",
        "Sum of receipt gas",
        life_series,
        figures / f"{cost_id}-accept-lifecycle-gas-vs-count.png",
    )

    comparisons = []
    by_count: dict[int, dict[str, dict[str, str]]] = defaultdict(dict)
    for row in submits:
        by_count[int(row["artifact_count"])][row["strategy"]] = row
    pairs = (
        ("individual-hash", "merkle-root"),
        ("individual-hash", "manifest-hash"),
        ("merkle-root", "manifest-hash"),
    )
    for count, group in sorted(by_count.items()):
        for left, right in pairs:
            if left not in group or right not in group:
                continue
            left_gas = int(group[left]["gas_used"])
            right_gas = int(group[right]["gas_used"])
            comparisons.append(
                {
                    "run_id": cost_id,
                    "git_commit": cost_commit,
                    "metric": "accept_submit_gas",
                    "artifact_count": count,
                    "left_strategy": left,
                    "right_strategy": right,
                    "left_gas": left_gas,
                    "right_gas": right_gas,
                    "left_minus_right": left_gas - right_gas,
                }
            )
    write_csv(
        derived / f"{cost_id}-submit-comparisons.csv",
        comparisons,
        ["run_id", "git_commit", "metric", "artifact_count", "left_strategy", "right_strategy", "left_gas", "right_gas", "left_minus_right"],
    )

    crossings = []
    for left, right in pairs:
        points = [row for row in comparisons if row["left_strategy"] == left and row["right_strategy"] == right]
        above = [int(row["artifact_count"]) for row in points if int(row["left_minus_right"]) > 0]
        below = [int(row["artifact_count"]) for row in points if int(row["left_minus_right"]) < 0]
        equal = [int(row["artifact_count"]) for row in points if int(row["left_minus_right"]) == 0]
        crossings.append(
            {
                "metric": "accept_submit_gas",
                "left_strategy": left,
                "right_strategy": right,
                "measured_counts": " ".join(str(row["artifact_count"]) for row in points),
                "counts_left_higher": " ".join(str(count) for count in above) or "none",
                "counts_right_higher": " ".join(str(count) for count in below) or "none",
                "counts_equal": " ".join(str(count) for count in equal) or "none",
                "smallest_measured_count_left_higher": min(above) if above else "none",
            }
        )
    write_csv(
        derived / f"{cost_id}-observed-order.csv",
        crossings,
        [
            "metric",
            "left_strategy",
            "right_strategy",
            "measured_counts",
            "counts_left_higher",
            "counts_right_higher",
            "counts_equal",
            "smallest_measured_count_left_higher",
        ],
    )

    canonical = [
        row
        for row in verification
        if row["dataset"] == "canonical"
        and row["artifact_bytes"] == "32"
        and row["evidence_mix"] == "all-file"
        and row["delivery_version"] == "1"
    ]
    k_values = sorted({int(row["items_verified"]) for row in canonical if row["verification_mode"] == "offchain" and row["tamper_type"] == "none"})
    k_rows = []
    gas_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for strategy in ("individual-hash", "merkle-root"):
        items = [
            row
            for row in canonical
            if row["strategy"] == strategy and row["verification_mode"] == "onchain_call" and row["tamper_type"] == "none" and row["item_index"] != ""
        ]
        by_n: dict[int, list[dict[str, str]]] = defaultdict(list)
        for row in items:
            by_n[int(row["artifact_count"])].append(row)
        for count, group in sorted(by_n.items()):
            for k in k_values:
                if k > count:
                    continue
                chosen = [row for row in group if int(row["item_index"]) < k]
                indexes = {int(row["item_index"]) for row in chosen}
                if indexes != set(range(k)) or any(row["verification_gas"] == "" for row in chosen):
                    continue
                gas = sum(int(row["verification_gas"]) for row in chosen)
                k_rows.append(
                    {
                        "run_id": research_id,
                        "strategy": strategy,
                        "artifact_count": count,
                        "items_verified": k,
                        "verification_gas": gas,
                        "calls": len(chosen),
                        "source": "sum of measured item calls",
                    }
                )
                if k == count:
                    gas_series[strategy].append((count, gas))
    for row in canonical:
        if row["strategy"] != "manifest-hash" or row["verification_mode"] != "onchain_call" or row["tamper_type"] != "none":
            continue
        gas = row["verification_gas"]
        k_rows.append(
            {
                "run_id": research_id,
                "strategy": "manifest-hash",
                "artifact_count": int(row["artifact_count"]),
                "items_verified": int(row["items_verified"]),
                "verification_gas": gas,
                "calls": 1 if gas else 0,
                "source": "one manifest hash call" if gas else "not_verifiable",
            }
        )
        if gas and int(row["items_verified"]) == int(row["artifact_count"]):
            gas_series["manifest-hash"].append((int(row["artifact_count"]), int(gas)))
    write_csv(
        derived / f"{research_id}-verification-k.csv",
        k_rows,
        ["run_id", "strategy", "artifact_count", "items_verified", "verification_gas", "calls", "source"],
    )
    plot_lines(
        f"On-chain verification gas for all items\n{caption}",
        "Artifact count",
        "debug_traceCall gas",
        gas_series,
        figures / f"{research_id}-verification-gas-vs-count.png",
    )

    proof_one: dict[str, list[tuple[float, float]]] = defaultdict(list)
    proof_all: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for row in canonical:
        if row["verification_mode"] != "offchain" or row["tamper_type"] != "none" or row["proof_bytes"] == "":
            continue
        count = int(row["artifact_count"])
        items = int(row["items_verified"])
        proof = int(row["proof_bytes"])
        if items == 1:
            proof_one[row["strategy"]].append((count, proof))
        if items == count:
            proof_all[row["strategy"]].append((count, proof))
    plot_lines(
        f"Merkle proof bytes for item 0\n{caption}",
        "Artifact count",
        "Proof bytes",
        proof_one,
        figures / f"{research_id}-proof-bytes-item0.png",
    )
    plot_lines(
        f"Sum of proof bytes for every item\n{caption}",
        "Artifact count",
        "Proof bytes",
        proof_all,
        figures / f"{research_id}-proof-bytes-all-items.png",
    )

    trial_groups: dict[tuple[str, ...], list[float]] = defaultdict(list)
    for row in samples:
        if row["phase"] != "trial":
            continue
        key = (
            row["strategy"],
            row["artifact_count"],
            row["artifact_bytes"],
            row["evidence_mix"],
            row["items_verified"],
            row["operation"],
            row["case_name"],
        )
        trial_groups[key].append(float(row["elapsed_ms"]))
    suite = "full" if "-full-" in research_id else "smoke"
    minimum = 30 if suite == "full" else 5
    timing_summary = []
    short = False
    for key, values in sorted(trial_groups.items()):
        if len(values) < minimum:
            short = True
        timing_summary.append(
            {
                "run_id": research_id,
                "git_commit": research_commit,
                "strategy": key[0],
                "artifact_count": key[1],
                "artifact_bytes": key[2],
                "evidence_mix": key[3],
                "items_verified": key[4],
                "operation": key[5],
                "case_name": key[6],
                "n": len(values),
                "median_ms": f"{nearest_rank(values, 50):.4f}",
                "p95_ms": f"{nearest_rank(values, 95):.4f}",
                "percentile_method": "nearest-rank",
            }
        )
    write_csv(
        derived / f"{research_id}-timing-summary.csv",
        timing_summary,
        [
            "run_id",
            "git_commit",
            "strategy",
            "artifact_count",
            "artifact_bytes",
            "evidence_mix",
            "items_verified",
            "operation",
            "case_name",
            "n",
            "median_ms",
            "p95_ms",
            "percentile_method",
        ],
    )
    time_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    p95_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for row in timing_summary:
        if row["operation"] != "verification" or row["case_name"] != "valid" or row["artifact_bytes"] != "32" or row["evidence_mix"] != "all-file":
            continue
        if int(row["items_verified"]) != int(row["artifact_count"]):
            continue
        count = int(row["artifact_count"])
        time_series[str(row["strategy"])].append((count, float(row["median_ms"])))
        p95_series[str(row["strategy"])].append((count, float(row["p95_ms"])))
    fig, ax = plt.subplots(figsize=(8.2, 5.0))
    for name, points in time_series.items():
        points = sorted(points)
        ax.plot([point[0] for point in points], [point[1] for point in points], marker="o", color=COLORS.get(name, "#111827"), label=f"{name} median")
        high = sorted(p95_series[name])
        ax.plot([point[0] for point in high], [point[1] for point in high], marker="x", linestyle="--", color=COLORS.get(name, "#111827"), label=f"{name} p95")
    ax.set_title(f"Off-chain verification time, all items, 32-byte files\n{caption}")
    ax.set_xlabel("Artifact count")
    ax.set_ylabel("Nearest-rank milliseconds")
    ax.legend(fontsize=8)
    ax.grid(True, axis="y", linewidth=0.4, alpha=0.6)
    fig.tight_layout()
    save(fig, figures / f"{research_id}-verification-time-vs-count.png")

    size_submit = [row for row in size_rows if row["function_name"] == "submit" and row["tx_success"] == "true" and row["evidence_mix"] == "all-file"]
    size_series: dict[str, list[tuple[float, float]]] = defaultdict(list)
    largest = max((int(row["artifact_count"]) for row in size_submit), default=0)
    for row in size_submit:
        if int(row["artifact_count"]) != largest:
            continue
        size_series[row["strategy"]].append((int(row["artifact_bytes"]), int(row["gas_used"])))
    plot_lines(
        f"Submit receipt gas by file size, n={largest}, all files\n{caption}",
        "Artifact bytes",
        "submitDelivery gas",
        size_series,
        figures / f"{research_id}-submit-gas-vs-bytes.png",
    )

    false_accept = sum(1 for row in verification if row["false_accept"] == "true")
    false_reject = sum(1 for row in verification if row["false_reject"] == "true")
    mismatches = sum(1 for row in verification if row["class_match"] != "true")
    passed = sum(1 for row in correctness if row["pass"] == "true")
    failed = len(correctness) - passed
    fig, axes = plt.subplots(1, 2, figsize=(8.6, 4.4))
    axes[0].bar(["pass", "fail"], [passed, failed], color=["#0f766e", "#b45309"])
    axes[0].set_title("Lifecycle rows")
    axes[0].set_ylabel("Rows")
    axes[1].bar(["false accept", "false reject"], [false_accept, false_reject], color=["#b91c1c", "#1d4ed8"])
    axes[1].set_title("Verification rows")
    fig.suptitle(caption)
    fig.tight_layout()
    save(fig, figures / f"{research_id}-correctness.png")

    print(f"Research run {research_id} commit {short_commit(research_commit)} dirty {research_dirty}")
    print(f"Cost run {cost_id} commit {short_commit(cost_commit)}")
    print(f"Correctness {passed} pass, {failed} fail")
    print(f"False accepts {false_accept}, false rejects {false_reject}, class mismatches {mismatches}")
    for row in crossings:
        print(
            f"Submit {row['left_strategy']} vs {row['right_strategy']}: "
            f"left higher at [{row['counts_left_higher']}], right higher at [{row['counts_right_higher']}], equal at [{row['counts_equal']}]"
        )

    problems = 0
    cost_by = {(row["strategy"], int(row["artifact_count"])): row for row in submits}
    for row in size_rows:
        if row["function_name"] != "submit" or row["evidence_mix"] != "all-file" or row["artifact_bytes"] != "32":
            continue
        other = cost_by.get((row["strategy"], int(row["artifact_count"])))
        if other is None:
            continue
        gas = int(row["gas_used"])
        other_gas = int(other["gas_used"])
        delta = gas - other_gas
        zero_delta = int(row["calldata_zero_bytes"]) - int(other["calldata_zero_bytes"])
        same_length = row["calldata_bytes"] == other["calldata_bytes"]
        explained = delta == 0 or (same_length and delta == -12 * zero_delta)
        print(
            f"Cross-check {row['strategy']} n={row['artifact_count']}: size {gas}, cost {other_gas}, delta {delta}, zero-byte delta {zero_delta}"
        )
        if not explained:
            problems += 1
            print("  Unexplained gas difference.", file=sys.stderr)
    if short:
        print(f"A timing series has fewer than {minimum} trial samples.", file=sys.stderr)
        problems += 1
    if false_accept or false_reject or mismatches or failed:
        problems += 1
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
