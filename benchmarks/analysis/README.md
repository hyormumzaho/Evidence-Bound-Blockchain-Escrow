# Stage 4.3 analysis

Reads **only** Stage 4.2 full-campaign artifacts. Does not re-run experiments or mix smoke results.

## Dependency

```bash
python3 -m pip install -r benchmarks/analysis/requirements.txt
```

Matplotlib is the only required plotting dependency.

## One command

From the repository root:

```bash
pnpm figures
# or
python3 benchmarks/analysis/plot_figures.py
```

Optional stamp override:

```bash
python3 benchmarks/analysis/plot_figures.py --stamp phase4-stage-4.2-full-2026-11-30T16-57-48-714Z
```

Outputs:

- `benchmarks/results/figures/*.{png,pdf,svg}` (300 DPI PNG)
- `benchmarks/results/processed/<stamp>.stage43-validation.json`
- `benchmarks/results/processed/<stamp>.break-even.json`
