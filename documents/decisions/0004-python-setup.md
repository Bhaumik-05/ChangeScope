# 0004 — Python setup of the intelligence service

**Status:** Proposed (F13 plan, 26 December 2026)

## Decision

1. `services/intelligence/` is one Python project with one package, `cs_intelligence`. F13 adds `dataset/`; F14, F15 and F16 add their own folders beside it.
2. Python 3.14, as the F13 spec says, locally and in CI.
3. `uv` installs the dependencies and keeps `uv.lock`, which is committed. CI uses `--locked`, so a stale lockfile fails.
4. The checks are `ruff check`, `ruff format --check`, `mypy --strict` and `pytest`. `pnpm check:py` runs all four. `pnpm check` does not, so work on the engine still needs no Python.
5. CI runs them in a separate job on Linux and Windows.

## Why

- The architecture asks for a committed lockfile for Python. `uv.lock` is one file for all systems and includes hashes.
- `uv` can install Python 3.14 itself, so three computers and CI get the same version.
- Four features build on this layout, so changing it later costs more than choosing it now.
- Checked: `uv` 0.14.0 syncs and runs `pytest` on 3.14 on Windows. The libraries F13 needs have wheels for Windows and Linux. For later features, pip finds wheels of `xgboost`, `shap`, `scikit-learn` and `fastapi`.

## Rejected

- `pip` with `requirements.txt`: no extra tool, but a lockfile with hashes for two systems has to be made by hand or with another tool.
- Poetry: does the same, but does not install Python.
- A separate project for the dataset: F14 reads its files and shares its configuration.

## Consequence

Everyone who works on M07 or M08 installs `uv` once. PyTorch on Python 3.14 was not checked. If F14 finds no wheel, it lowers the Python version for the whole project in `.python-version` and `pyproject.toml`.
