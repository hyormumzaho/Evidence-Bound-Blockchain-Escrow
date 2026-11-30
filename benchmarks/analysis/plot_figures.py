#!/usr/bin/env python3
"""
Stage 4.3 — validate Stage 4.2 full-campaign artifacts and generate figures.

Reads real CSV/JSON only. Does not hard-code measurement values.
Does not re-run on-chain experiments.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import matplotlib.pyplot as plt
from matplotlib.ticker import LogLocator, NullFormatter


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STAMP = "phase4-stage-4.2-full-2026-11-30T16-57-48-714Z"
COLOR_INDIVIDUAL = "#1f4e79"  # steel blue
COLOR_MERKLE = "#c45c26"  # burnt orange
COLOR_GRID = "#d0d0d0"


@dataclass
class Trial:
    variant: str
    n: int
    submit_transaction_gas_used: int
    submit_intrinsic_gas: int
    submit_execution_gas: int
    submit_gas_estimate: int
    verify_gas_estimate: int
    submit_calldata_bytes: int
    verify_calldata_bytes: int
    merkle_proof_bytes: int
    on_chain_evidence_storage_bytes: int
    storage_footprint_method: str
    verify_status: int
    merkle_tree_construction_role: str
    content_hashing_median_ms: float
    content_hashing_p95_ms: float
    leaf_commitment_generation_median_ms: float
    leaf_commitment_generation_p95_ms: float
    merkle_tree_construction_median_ms: float
    merkle_tree_construction_p95_ms: float
    proof_generation_median_ms: float | None
    proof_generation_p95_ms: float | None
    single_item_verification_median_ms: float
    single_item_verification_p95_ms: float
    content_hashing_samples: list[float]
    leaf_samples: list[float]
    tree_samples: list[float]
    proof_samples: list[float] | None
    verify_samples: list[float]
    submit_tx_hash: str


def parse_samples(raw: str | None) -> list[float]:
    if raw is None or raw == "":
        return []
    return [float(x) for x in raw.split("|") if x != ""]


def load_trials_csv(path: Path) -> list[Trial]:
    trials: list[Trial] = []
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            if row["mode"] != "full":
                raise SystemExit(f"Refusing non-full row in {path}")
            proof_med = row["proof_generation_median_ms"]
            proof_p95 = row["proof_generation_p95_ms"]
            trials.append(
                Trial(
                    variant=row["variant"],
                    n=int(row["n"]),
                    submit_transaction_gas_used=int(row["submit_transaction_gas_used"]),
                    submit_intrinsic_gas=int(row["submit_intrinsic_gas"]),
                    submit_execution_gas=int(row["submit_execution_gas"]),
                    submit_gas_estimate=int(row["submit_gas_estimate"]),
                    verify_gas_estimate=int(row["verify_gas_estimate"]),
                    submit_calldata_bytes=int(row["submit_calldata_bytes"]),
                    verify_calldata_bytes=int(row["verify_calldata_bytes"]),
                    merkle_proof_bytes=int(row["merkle_proof_bytes"]),
                    on_chain_evidence_storage_bytes=int(row["on_chain_evidence_storage_bytes"]),
                    storage_footprint_method=row["storage_footprint_method"],
                    verify_status=int(row["verify_status"]),
                    merkle_tree_construction_role=row["merkle_tree_construction_role"],
                    content_hashing_median_ms=float(row["content_hashing_median_ms"]),
                    content_hashing_p95_ms=float(row["content_hashing_p95_ms"]),
                    leaf_commitment_generation_median_ms=float(
                        row["leaf_commitment_generation_median_ms"]
                    ),
                    leaf_commitment_generation_p95_ms=float(
                        row["leaf_commitment_generation_p95_ms"]
                    ),
                    merkle_tree_construction_median_ms=float(
                        row["merkle_tree_construction_median_ms"]
                    ),
                    merkle_tree_construction_p95_ms=float(
                        row["merkle_tree_construction_p95_ms"]
                    ),
                    proof_generation_median_ms=None if proof_med == "" else float(proof_med),
                    proof_generation_p95_ms=None if proof_p95 == "" else float(proof_p95),
                    single_item_verification_median_ms=float(
                        row["single_item_verification_median_ms"]
                    ),
                    single_item_verification_p95_ms=float(
                        row["single_item_verification_p95_ms"]
                    ),
                    content_hashing_samples=parse_samples(row["content_hashing_samples_ms"]),
                    leaf_samples=parse_samples(row["leaf_commitment_generation_samples_ms"]),
                    tree_samples=parse_samples(row["merkle_tree_construction_samples_ms"]),
                    proof_samples=parse_samples(row.get("proof_generation_samples_ms")),
                    verify_samples=parse_samples(row["single_item_verification_samples_ms"]),
                    submit_tx_hash=row["submit_tx_hash"],
                )
            )
    return trials


def savings_percent(individual: float, merkle: float) -> float:
    if individual == 0:
        return float("nan") if merkle != 0 else 0.0
    return (individual - merkle) / individual * 100.0


def almost_equal(a: float, b: float, rel: float = 1e-9, abs_tol: float = 1e-9) -> bool:
    return abs(a - b) <= max(abs_tol, rel * max(abs(a), abs(b)))


def validate(
    raw: dict[str, Any],
    summary: dict[str, Any],
    trials: list[Trial],
    comparison_csv: Path,
) -> dict[str, Any]:
    checks: list[str] = []
    errors: list[str] = []

    if raw["metadata"]["mode"] != "full":
        errors.append("raw mode is not full")
    if "smoke" in raw["metadata"]["experimentId"]:
        errors.append("raw experimentId looks like smoke")
    if len(raw["trials"]) != 14:
        errors.append(f"raw trials={len(raw['trials'])}, expected 14")
    if len(trials) != 14:
        errors.append(f"csv trials={len(trials)}, expected 14")
    else:
        checks.append("csv_trial_count=14")

    # Cross-check CSV against raw JSON (source of truth).
    raw_by_key = {
        (t["variant"], t["n"]): t for t in raw["trials"]
    }
    for t in trials:
        key = (t.variant, t.n)
        if key not in raw_by_key:
            errors.append(f"missing raw trial {key}")
            continue
        r = raw_by_key[key]
        pairs = [
            ("submitTransactionGasUsed", t.submit_transaction_gas_used, r["gas"]["submitTransactionGasUsed"]),
            ("submitExecutionGas", t.submit_execution_gas, r["gas"]["submitExecutionGas"]),
            ("verifyGasEstimate", t.verify_gas_estimate, r["gas"]["verifyGasEstimate"]),
            ("submitCalldataBytes", t.submit_calldata_bytes, r["sizes"]["submitCalldataBytes"]),
            ("verifyCalldataBytes", t.verify_calldata_bytes, r["sizes"]["verifyCalldataBytes"]),
            ("merkleProofBytes", t.merkle_proof_bytes, r["sizes"]["merkleProofBytes"]),
            (
                "storage",
                t.on_chain_evidence_storage_bytes,
                r["sizes"]["onChainEvidenceStorageBytes"],
            ),
        ]
        for name, a, b in pairs:
            if a != b:
                errors.append(f"{key} CSV/raw mismatch {name}: {a} vs {b}")
        if t.verify_status != 0 or r["verifyStatus"] != 0:
            errors.append(f"{key} verify not Valid")
        if t.storage_footprint_method != "analytical":
            errors.append(f"{key} storage not analytical")
        if len(t.content_hashing_samples) == 0 or len(t.verify_samples) == 0:
            errors.append(f"{key} missing raw timing samples")
        if t.submit_transaction_gas_used != t.submit_intrinsic_gas + t.submit_execution_gas:
            errors.append(f"{key} gas identity broken")

    # Recalculate comparisons and check summary + comparison CSV.
    by_n: dict[int, dict[str, Trial]] = {}
    for t in trials:
        by_n.setdefault(t.n, {})[t.variant] = t

    recomputed = []
    for n in sorted(by_n):
        ind = by_n[n]["individual-hash"]
        mer = by_n[n]["merkle-root"]
        recomputed.append(
            {
                "n": n,
                "absoluteGasDifference": ind.submit_transaction_gas_used
                - mer.submit_transaction_gas_used,
                "gasSavingsPercent": savings_percent(
                    ind.submit_transaction_gas_used, mer.submit_transaction_gas_used
                ),
                "calldataSavingsPercent": savings_percent(
                    ind.submit_calldata_bytes, mer.submit_calldata_bytes
                ),
                "storageSavingsPercent": savings_percent(
                    ind.on_chain_evidence_storage_bytes,
                    mer.on_chain_evidence_storage_bytes,
                ),
                "verificationGasDifference": ind.verify_gas_estimate - mer.verify_gas_estimate,
            }
        )

    for rc, sc in zip(recomputed, summary.get("comparisons", []), strict=True):
        for field in rc:
            if field == "n":
                continue
            if not almost_equal(float(rc[field]), float(sc[field])):
                errors.append(
                    f"summary comparison N={rc['n']} {field}: "
                    f"recomputed={rc[field]} summary={sc[field]}"
                )
    checks.append("comparisons_recomputed_match_summary")

    with comparison_csv.open(newline="", encoding="utf-8") as f:
        cmp_rows = list(csv.DictReader(f))
    if len(cmp_rows) != 7:
        errors.append(f"comparison csv rows={len(cmp_rows)}, expected 7")
    for rc, row in zip(recomputed, cmp_rows, strict=True):
        if int(row["n"]) != rc["n"]:
            errors.append("comparison csv N order mismatch")
        if not almost_equal(float(row["gas_savings_percent"]), rc["gasSavingsPercent"]):
            errors.append(f"comparison csv gas savings mismatch N={rc['n']}")
    checks.append("comparisons_recomputed_match_csv")

    expected_sizes = [1, 2, 4, 8, 16, 32, 64]
    if sorted({t.n for t in trials}) != expected_sizes:
        errors.append(f"unexpected size set: {sorted({t.n for t in trials})}")
    else:
        checks.append("sizes=1,2,4,8,16,32,64")

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "checks": checks,
        "recomputedComparisons": recomputed,
        "trialCount": len(trials),
        "experimentId": raw["metadata"]["experimentId"],
        "gitCommitHash": raw["metadata"]["gitCommitHash"],
        "gitDirty": raw["metadata"]["gitDirty"],
        "evmVersion": raw["metadata"]["evmVersion"],
        "randomSeed": raw["metadata"]["randomSeed"],
    }


def style_academic() -> None:
    plt.rcParams.update(
        {
            "figure.dpi": 150,
            "savefig.dpi": 300,
            "font.family": "serif",
            "font.size": 11,
            "axes.labelsize": 12,
            "axes.titlesize": 13,
            "legend.fontsize": 9,
            "axes.grid": True,
            "grid.color": COLOR_GRID,
            "grid.linestyle": "--",
            "grid.linewidth": 0.6,
            "axes.spines.top": False,
            "axes.spines.right": False,
        }
    )


def setup_log2_x(ax: Any, xs: list[int]) -> None:
    ax.set_xscale("log", base=2)
    ax.set_xticks(xs)
    ax.xaxis.set_major_formatter(plt.FuncFormatter(lambda v, _pos: f"{int(v)}"))
    ax.xaxis.set_minor_formatter(NullFormatter())
    ax.xaxis.set_major_locator(LogLocator(base=2))
    ax.set_xlim(min(xs) * 0.85, max(xs) * 1.15)


def series_by_variant(trials: list[Trial], variant: str) -> list[Trial]:
    return sorted([t for t in trials if t.variant == variant], key=lambda t: t.n)


def save_figure(fig: Any, out_dir: Path, stem: str) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    fig.tight_layout()
    fig.savefig(out_dir / f"{stem}.png", dpi=300, bbox_inches="tight")
    fig.savefig(out_dir / f"{stem}.pdf", bbox_inches="tight")
    fig.savefig(out_dir / f"{stem}.svg", bbox_inches="tight")
    plt.close(fig)


def plot_two_lines(
    trials: list[Trial],
    out_dir: Path,
    stem: str,
    title: str,
    ylabel: str,
    getter,
    yscale: str | None = None,
) -> None:
    ind = series_by_variant(trials, "individual-hash")
    mer = series_by_variant(trials, "merkle-root")
    xs = [t.n for t in ind]
    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    ax.plot(
        xs,
        [getter(t) for t in ind],
        marker="o",
        color=COLOR_INDIVIDUAL,
        label="Individual Hash",
        linewidth=1.8,
    )
    ax.plot(
        [t.n for t in mer],
        [getter(t) for t in mer],
        marker="s",
        color=COLOR_MERKLE,
        label="Merkle Root",
        linewidth=1.8,
    )
    setup_log2_x(ax, xs)
    if yscale:
        ax.set_yscale(yscale)
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel(ylabel)
    ax.set_title(title)
    ax.legend(frameon=False)
    save_figure(fig, out_dir, stem)


def plot_savings(trials: list[Trial], out_dir: Path) -> None:
    by_n: dict[int, dict[str, Trial]] = {}
    for t in trials:
        by_n.setdefault(t.n, {})[t.variant] = t
    ns = sorted(by_n)
    ys = [
        savings_percent(
            by_n[n]["individual-hash"].submit_transaction_gas_used,
            by_n[n]["merkle-root"].submit_transaction_gas_used,
        )
        for n in ns
    ]
    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    ax.plot(ns, ys, marker="D", color=COLOR_MERKLE, linewidth=1.8, label="Gas savings (Merkle vs Individual)")
    setup_log2_x(ax, ns)
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel("Submission gas savings (%)")
    ax.set_title("Submission transaction gas savings percentage")
    ax.axhline(0, color="#666666", linewidth=0.8)
    ax.legend(frameon=False)
    save_figure(fig, out_dir, "03_submission_gas_savings_percent")


def plot_merkle_proof(trials: list[Trial], out_dir: Path) -> None:
    mer = series_by_variant(trials, "merkle-root")
    xs = [t.n for t in mer]
    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    ax.plot(
        xs,
        [t.merkle_proof_bytes for t in mer],
        marker="s",
        color=COLOR_MERKLE,
        linewidth=1.8,
        label="Merkle proof size",
    )
    setup_log2_x(ax, xs)
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel("Merkle proof size (bytes)")
    ax.set_title("Merkle proof size versus N")
    ax.legend(frameon=False)
    save_figure(fig, out_dir, "08_merkle_proof_size")


def plot_offchain_preparation(trials: list[Trial], out_dir: Path) -> None:
    """
    Separate component medians. Does NOT plot optional Individual tree baseline
    as a required Individual cost. Does NOT sum medians into a fake total-process median.
    """
    ind = series_by_variant(trials, "individual-hash")
    mer = series_by_variant(trials, "merkle-root")
    xs = [t.n for t in ind]

    fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.6), sharey=True)

    # Individual required preparation components
    ax = axes[0]
    ax.plot(
        xs,
        [t.content_hashing_median_ms for t in ind],
        marker="o",
        color="#4c78a8",
        label="Content hashing (median)",
    )
    ax.plot(
        xs,
        [t.leaf_commitment_generation_median_ms for t in ind],
        marker="o",
        color=COLOR_INDIVIDUAL,
        label="Leaf commitment generation (median)",
    )
    ax.fill_between(
        xs,
        [t.content_hashing_median_ms for t in ind],
        [t.content_hashing_p95_ms for t in ind],
        color="#4c78a8",
        alpha=0.15,
        label="Content hashing median→p95 band",
    )
    ax.fill_between(
        xs,
        [t.leaf_commitment_generation_median_ms for t in ind],
        [t.leaf_commitment_generation_p95_ms for t in ind],
        color=COLOR_INDIVIDUAL,
        alpha=0.12,
        label="Leaf generation median→p95 band",
    )
    setup_log2_x(ax, xs)
    ax.set_yscale("log")
    ax.set_title("Individual Hash (required prep)")
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel("Wall-clock time (ms)")
    ax.legend(frameon=False, fontsize=8)

    # Merkle required preparation components
    ax = axes[1]
    ax.plot(
        xs,
        [t.content_hashing_median_ms for t in mer],
        marker="s",
        color="#4c78a8",
        label="Content hashing (median)",
    )
    ax.plot(
        xs,
        [t.leaf_commitment_generation_median_ms for t in mer],
        marker="s",
        color="#8c2d04",
        label="Leaf commitment generation (median)",
    )
    ax.plot(
        xs,
        [t.merkle_tree_construction_median_ms for t in mer],
        marker="s",
        color=COLOR_MERKLE,
        label="Merkle tree construction (median)",
    )
    ax.plot(
        xs,
        [t.proof_generation_median_ms for t in mer],
        marker="s",
        color="#d4a017",
        label="Proof generation (median)",
    )
    setup_log2_x(ax, xs)
    ax.set_yscale("log")
    ax.set_title("Merkle Root (required prep)")
    ax.set_xlabel("Number of evidence items (N)")
    ax.legend(frameon=False, fontsize=8)

    fig.suptitle(
        "Off-chain preparation component timings (separate medians; not a summed process median)",
        y=1.02,
    )
    save_figure(fig, out_dir, "09_offchain_preparation_time")


def plot_offchain_verify(trials: list[Trial], out_dir: Path) -> None:
    ind = series_by_variant(trials, "individual-hash")
    mer = series_by_variant(trials, "merkle-root")
    xs = [t.n for t in ind]
    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    ax.plot(
        xs,
        [t.single_item_verification_median_ms for t in ind],
        marker="o",
        color=COLOR_INDIVIDUAL,
        linewidth=1.8,
        label="Individual Hash median",
    )
    ax.plot(
        xs,
        [t.single_item_verification_p95_ms for t in ind],
        linestyle="--",
        color=COLOR_INDIVIDUAL,
        alpha=0.75,
        label="Individual Hash p95",
    )
    ax.plot(
        [t.n for t in mer],
        [t.single_item_verification_median_ms for t in mer],
        marker="s",
        color=COLOR_MERKLE,
        linewidth=1.8,
        label="Merkle Root median",
    )
    ax.plot(
        [t.n for t in mer],
        [t.single_item_verification_p95_ms for t in mer],
        linestyle="--",
        color=COLOR_MERKLE,
        alpha=0.75,
        label="Merkle Root p95",
    )
    setup_log2_x(ax, xs)
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel("Wall-clock time (ms)")
    ax.set_title("Off-chain single-item verification time (median and p95)")
    ax.legend(frameon=False)
    save_figure(fig, out_dir, "10_offchain_single_item_verification_time")


def break_even_analysis(trials: list[Trial]) -> dict[str, Any]:
    """
    Illustrative model only:
      TotalEstimatedGas(N, K) = submit_tx_gas(N) + K * verify_gas_estimate(N)
    Find smallest integer K >= 0 where Merkle total >= Individual total
    (i.e., submission advantage of Merkle is offset by extra verification costs).
    If Merkle verify is cheaper, break-even may not exist for that N.
    """
    by_n: dict[int, dict[str, Trial]] = {}
    for t in trials:
        by_n.setdefault(t.n, {})[t.variant] = t

    rows = []
    for n in sorted(by_n):
        ind = by_n[n]["individual-hash"]
        mer = by_n[n]["merkle-root"]
        d_submit = ind.submit_transaction_gas_used - mer.submit_transaction_gas_used
        d_verify = mer.verify_gas_estimate - ind.verify_gas_estimate
        # Merkle starts with lower/higher submit; extra verify cost per check is d_verify if positive.
        if d_submit <= 0:
            k_star = 0
            note = "Merkle has no submission advantage at this N under the measured values."
        elif d_verify <= 0:
            k_star = None
            note = (
                "Merkle verify estimate is not higher than Individual; "
                "submission advantage is not offset by verification in this model."
            )
        else:
            # Break-even when: M_s + K*M_v >= I_s + K*I_v
            # => K*(M_v - I_v) >= I_s - M_s
            # => K >= d_submit / d_verify
            k_star = math.ceil(d_submit / d_verify)
            note = (
                f"For K >= {k_star} paid on-chain verifies, illustrative Merkle total gas "
                "is no longer lower than Individual."
            )
        rows.append(
            {
                "n": n,
                "individualSubmitTxGas": ind.submit_transaction_gas_used,
                "merkleSubmitTxGas": mer.submit_transaction_gas_used,
                "individualVerifyGasEstimate": ind.verify_gas_estimate,
                "merkleVerifyGasEstimate": mer.verify_gas_estimate,
                "submissionAdvantageMerkle": d_submit,
                "extraVerifyCostMerklePerCheck": d_verify,
                "breakEvenK": k_star,
                "note": note,
            }
        )
    return {
        "model": "TotalEstimatedGas = submission_transaction_gas + K * verify_gas_estimate",
        "disclaimer": (
            "Illustrative analytical model for paid on-chain verification calls only. "
            "Ordinary off-chain eth_call / eth_estimateGas does not charge the user gas. "
            "This is not measured lifecycle transaction gas."
        ),
        "rows": rows,
    }


def plot_break_even(be: dict[str, Any], out_dir: Path) -> None:
    ns = [r["n"] for r in be["rows"] if r["breakEvenK"] is not None]
    ks = [r["breakEvenK"] for r in be["rows"] if r["breakEvenK"] is not None]
    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    if ns:
        ax.plot(ns, ks, marker="D", color="#333333", linewidth=1.8)
        setup_log2_x(ax, ns)
    ax.set_xlabel("Number of evidence items (N)")
    ax.set_ylabel("Break-even K (paid on-chain verifies)")
    ax.set_title("Illustrative break-even K for paid on-chain verification")
    ax.text(
        0.02,
        0.98,
        "Model only; eth_call is unpaid",
        transform=ax.transAxes,
        va="top",
        fontsize=8,
        color="#555555",
    )
    save_figure(fig, out_dir, "11_illustrative_break_even_k")


def generate_all_figures(trials: list[Trial], out_dir: Path) -> list[str]:
    style_academic()
    plot_two_lines(
        trials,
        out_dir,
        "01_submission_transaction_gas",
        "Submission transaction gas versus N",
        "Submission transaction gas used (gas)",
        lambda t: t.submit_transaction_gas_used,
    )
    plot_two_lines(
        trials,
        out_dir,
        "02_submission_execution_gas",
        "Submission execution gas versus N",
        "Submission execution gas (gas)",
        lambda t: t.submit_execution_gas,
    )
    plot_savings(trials, out_dir)
    plot_two_lines(
        trials,
        out_dir,
        "04_single_item_verification_gas_estimate",
        "Single-item on-chain verification gas estimate",
        "Verification gas estimate (gas)",
        lambda t: t.verify_gas_estimate,
    )
    plot_two_lines(
        trials,
        out_dir,
        "05_submission_calldata_size",
        "Submission calldata size versus N",
        "Submission calldata size (bytes)",
        lambda t: t.submit_calldata_bytes,
    )
    plot_two_lines(
        trials,
        out_dir,
        "06_verification_calldata_size",
        "Verification calldata size versus N",
        "Verification calldata size (bytes)",
        lambda t: t.verify_calldata_bytes,
    )
    plot_two_lines(
        trials,
        out_dir,
        "07_analytical_storage_footprint",
        "Analytical on-chain evidence storage footprint",
        "Analytical storage footprint (bytes)",
        lambda t: t.on_chain_evidence_storage_bytes,
    )
    plot_merkle_proof(trials, out_dir)
    plot_offchain_preparation(trials, out_dir)
    plot_offchain_verify(trials, out_dir)
    return [
        "01_submission_transaction_gas",
        "02_submission_execution_gas",
        "03_submission_gas_savings_percent",
        "04_single_item_verification_gas_estimate",
        "05_submission_calldata_size",
        "06_verification_calldata_size",
        "07_analytical_storage_footprint",
        "08_merkle_proof_size",
        "09_offchain_preparation_time",
        "10_offchain_single_item_verification_time",
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage 4.3 figure generation")
    parser.add_argument(
        "--stamp",
        default=DEFAULT_STAMP,
        help="Stage 4.2 full-campaign artifact stamp (no smoke)",
    )
    args = parser.parse_args()
    stamp = args.stamp

    raw_path = ROOT / "benchmarks/results/raw" / f"{stamp}.json"
    summary_path = ROOT / "benchmarks/results/processed" / f"{stamp}.summary.json"
    trials_csv = ROOT / "benchmarks/results/processed" / f"{stamp}.trials.csv"
    comparison_csv = ROOT / "benchmarks/results/processed" / f"{stamp}.comparison.csv"
    figures_dir = ROOT / "benchmarks/results/figures"
    analysis_out = ROOT / "benchmarks/results/processed"

    if "smoke" in stamp:
        raise SystemExit("Refusing to analyze smoke artifacts in Stage 4.3")

    raw = json.loads(raw_path.read_text(encoding="utf-8"))
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    trials = load_trials_csv(trials_csv)

    validation = validate(raw, summary, trials, comparison_csv)
    validation_path = analysis_out / f"{stamp}.stage43-validation.json"
    validation_path.write_text(json.dumps(validation, indent=2) + "\n", encoding="utf-8")
    if not validation["ok"]:
        raise SystemExit(f"Validation failed: {validation['errors']}")

    be = break_even_analysis(trials)
    be_path = analysis_out / f"{stamp}.break-even.json"
    be_path.write_text(json.dumps(be, indent=2) + "\n", encoding="utf-8")

    stems = generate_all_figures(trials, figures_dir)
    plot_break_even(be, figures_dir)
    stems = [*stems, "11_illustrative_break_even_k"]

    manifest = {
        "stamp": stamp,
        "rawPath": str(raw_path.relative_to(ROOT)),
        "validationPath": str(validation_path.relative_to(ROOT)),
        "breakEvenPath": str(be_path.relative_to(ROOT)),
        "figuresDir": str(figures_dir.relative_to(ROOT)),
        "figureStems": stems,
        "formats": ["png", "pdf", "svg"],
        "dpiPng": 300,
        "note": "Generated from Stage 4.2 full campaign only; smoke excluded.",
    }
    manifest_path = figures_dir / f"{stamp}.figures-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(json.dumps({"ok": True, "validation": validation["checks"], "manifest": manifest}, indent=2))


if __name__ == "__main__":
    main()
