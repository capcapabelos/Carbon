"""Auto-sampling helper for sklearn fallbacks.

sklearn estimators don't scale gracefully past a few hundred thousand
rows: LogisticRegression with lbfgs allocates O(n) memory, RandomForest
with default n_estimators=100 builds 100 trees over the full dataset,
KMeans does multi-pass scans. For datasets above ``DEFAULT_MAX_ROWS``
we down-sample uniformly at random with a deterministic seed.

Boosting adapters (xgb/lgb/catboost) handle big data natively and
should NOT call this helper. The orchestrator emits a Sentry warning
breadcrumb (PR4.5.7) when sampling fires.
"""

from __future__ import annotations

import logging

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

DEFAULT_MAX_ROWS = 100_000


def auto_sample(
    X: pd.DataFrame,
    y: pd.Series | None,
    *,
    max_rows: int = DEFAULT_MAX_ROWS,
    seed: int = 42,
) -> tuple[pd.DataFrame, pd.Series | None, bool]:
    """Down-sample to ``max_rows`` rows when ``len(X) > max_rows``.

    Returns ``(X_sampled, y_sampled, was_sampled)``. When the input
    fits, returns the input unchanged with ``was_sampled=False``.
    Stratified sampling is NOT applied — for severe class imbalance
    pass the data through a pre-sampler before this helper.
    """
    n = len(X)
    if n <= max_rows:
        return X, y, False

    rng = np.random.default_rng(seed)
    idx = rng.choice(n, size=max_rows, replace=False)
    idx.sort()  # preserve relative ordering (cheap monotonicity for downstream)

    X_sampled = X.iloc[idx].reset_index(drop=True)
    y_sampled = y.iloc[idx].reset_index(drop=True) if y is not None else None

    logger.info(
        "auto_sample down-sampled dataset",
        extra={"original_rows": n, "sampled_rows": max_rows, "seed": seed},
    )
    return X_sampled, y_sampled, True


__all__ = ["auto_sample", "DEFAULT_MAX_ROWS"]
