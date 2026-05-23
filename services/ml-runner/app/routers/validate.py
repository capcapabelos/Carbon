"""POST /validate-artifact — smoke-test a freshly uploaded model.

Called by the BullMQ validate-artifact worker after the Node side has
moved the staged blob into its canonical ml-models path. We:

  1. Download the artifact via the provided signed URL (streaming,
     SHA256 computed on the fly).
  2. joblib.load it through :func:`app.training.persist.load_model`
     (algorithm-agnostic since PR6.2).
  3. Return the computed sha256 + a few shape hints if introspectable.

This deliberately does NOT run a prediction. Inference requires the
caller to pass `instances` matching a signature; the upload flow has
neither yet (the signature is empty on a brand-new row). Confirming
that joblib can deserialise the object is enough to catch:

  - corrupt / truncated uploads
  - wrong-Python-version pickles (joblib.load raises)
  - non-pickleable payloads (txt files, ZIPs that aren't joblib)

A future PR can layer per-adapter typed validation by reading the
algorithm from a body field once the upload flow knows it.

Errors are returned as 4xx/5xx with `{ code, message }` so the Node
worker can branch deterministically and write a useful `failure_reason`
into the row.
"""

from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..auth import require_token
from ..storage import (
    DownloadIntegrityError,
    DownloadNetworkError,
    DownloadRejected,
    DownloadTimeout,
    SignedDownloadUrlExpired,
    download_file_from_signed_url,
)
from ..training.persist import load_model
from ..training.errors import PersistError

logger = logging.getLogger(__name__)

router = APIRouter()


# ── Request / Response ─────────────────────────────────────────────


class ValidateArtifactRequest(BaseModel):
    """Inputs from the validation worker.

    `expected_sha256` is optional: if the Node side computed a hash at
    commit time we re-verify; otherwise we just return what we measure
    so the worker can stamp it on the row.

    `input_example_download_url` is optional. When provided, the
    validator downloads it, runs `loaded.predict(df)` against the
    example, and infers an MLflow-style signature from the resulting
    inputs + outputs dtypes.
    """

    workspace_id: str
    model_id: str
    version_id: str
    version: int = Field(gt=0)
    artifact_download_url: str
    expected_sha256: str | None = None
    input_example_download_url: str | None = None


class SignatureField(BaseModel):
    """ColSpec equivalent from mlflow/types/schema.py:596-648."""
    name: str
    type: str  # one of: boolean|integer|long|float|double|string|binary|datetime
    optional: bool = False


class InferredSignature(BaseModel):
    inputs: list[SignatureField] = Field(default_factory=list)
    outputs: list[SignatureField] = Field(default_factory=list)


class ValidateArtifactResponse(BaseModel):
    ok: bool = True
    sha256: str
    bytes_downloaded: int
    # Best-effort introspection of the loaded object. Empty when joblib
    # gives us something opaque (e.g. a custom class with no rich repr).
    object_type: str | None = None
    # Adapter name registered in ALGORITHMS that matches `object_type`.
    # Null when the class isn't one of the 12 supported adapters — the
    # worker maps that to UNSUPPORTED_CLASS at the row level.
    algorithm: str | None = None
    # MLflow-style signature inferred from input_example + predict
    # output. Null when no input_example was attached at upload time.
    signature: InferredSignature | None = None


class ValidateArtifactError(BaseModel):
    code: str
    message: str


# ── Algorithm detection ────────────────────────────────────────────
#
# Maps the joblib-loaded object's FQN (`module.class`) to the adapter
# name registered in app.training.algorithms.ALGORITHMS. The worker
# stamps this on the version row so /predict/alias can dispatch to
# the right adapter without needing a training run config.
#
# Keep aligned with ALGORITHMS keys. Adding a new adapter? Add its
# canonical class FQN(s) here too.

_CLASS_FQN_TO_ALGORITHM: dict[str, str] = {
    # XGBoost
    'xgboost.sklearn.XGBClassifier':                  'xgboost_classifier',
    'xgboost.sklearn.XGBRegressor':                   'xgboost_regressor',
    # LightGBM
    'lightgbm.sklearn.LGBMClassifier':                'lightgbm_classifier',
    'lightgbm.sklearn.LGBMRegressor':                 'lightgbm_regressor',
    # CatBoost
    'catboost.core.CatBoostClassifier':               'catboost_classifier',
    'catboost.core.CatBoostRegressor':                'catboost_regressor',
    # sklearn fallbacks
    'sklearn.linear_model._logistic.LogisticRegression':         'sklearn_logistic',
    'sklearn.linear_model._base.LinearRegression':               'sklearn_linear_regression',
    'sklearn.ensemble._forest.RandomForestClassifier':           'sklearn_random_forest_classifier',
    'sklearn.ensemble._forest.RandomForestRegressor':            'sklearn_random_forest_regressor',
    # Unsupervised
    'sklearn.cluster._kmeans.KMeans':                 'kmeans',
    'sklearn.ensemble._iforest.IsolationForest':      'isolation_forest',
}


def _detect_algorithm(loaded: Any) -> tuple[str | None, str | None]:
    """Return (object_fqn, algorithm_name). Walks the MRO so subclasses
    of supported adapters still resolve (someone wrapping XGBClassifier
    in a custom class still ends up at `xgboost_classifier`)."""
    cls = type(loaded)
    fqn = f'{cls.__module__}.{cls.__name__}'
    if fqn in _CLASS_FQN_TO_ALGORITHM:
        return fqn, _CLASS_FQN_TO_ALGORITHM[fqn]
    for ancestor in cls.__mro__[1:]:  # skip self
        ancestor_fqn = f'{ancestor.__module__}.{ancestor.__name__}'
        if ancestor_fqn in _CLASS_FQN_TO_ALGORITHM:
            return fqn, _CLASS_FQN_TO_ALGORITHM[ancestor_fqn]
    return fqn, None


# ── Signature inference (Tier 2.1) ─────────────────────────────────
#
# MLflow's infer_signature inspects a sample input + output and
# materialises a Schema. We do the simpler tabular case (DataFrame in,
# 1D-or-2D array out) that covers our 12 classical adapters.

# pandas dtype kind → MLflow DataType (mlflow/types/schema.py:40-108).
# 'b' bool · 'i' int (treated as long for safety on 64-bit) ·
# 'u' uint (treated as long; we don't have a uint DataType) ·
# 'f' float (treated as double for safety on 64-bit) ·
# 'O' object (string-like) · 'M' datetime · 'S' bytes.
def _pandas_kind_to_mlflow(kind: str, itemsize: int | None = None) -> str:
    if kind == 'b': return 'boolean'
    if kind == 'i' or kind == 'u':
        # int32 → integer; int64 → long. itemsize=4 → integer.
        return 'integer' if (itemsize == 4) else 'long'
    if kind == 'f':
        return 'float' if (itemsize == 4) else 'double'
    if kind == 'M': return 'datetime'
    if kind == 'S': return 'binary'
    # 'O' or anything else → string fallback (consistent with MLflow).
    return 'string'


def _extract_feature_names(loaded: Any) -> list[str] | None:
    """Best-effort feature-name extraction from the loaded estimator,
    without requiring an input example. Covers the 12 classical
    adapters; returns None when the estimator doesn't expose names.

    Order of patterns matters — CatBoost exposes both
    ``feature_names_`` and (via sklearn fit) ``feature_names_in_``;
    we trust the library-native attribute first.
    """
    # CatBoost: classifier + regressor both expose feature_names_ as a
    # list of str, set during .fit() regardless of input type.
    names = getattr(loaded, 'feature_names_', None)
    if isinstance(names, (list, tuple)) and names and all(isinstance(n, str) for n in names):
        return list(names)

    # LightGBM sklearn API: feature_name_ (singular, list[str]).
    names = getattr(loaded, 'feature_name_', None)
    if isinstance(names, (list, tuple)) and names and all(isinstance(n, str) for n in names):
        return list(names)

    # LightGBM booster path (post .booster_ access).
    booster = getattr(loaded, 'booster_', None)
    if booster is not None:
        try:
            names = booster.feature_name()
            if isinstance(names, list) and names and all(isinstance(n, str) for n in names):
                return list(names)
        except Exception:  # noqa: BLE001
            pass

    # XGBoost sklearn API (1.6+) prefers feature_names_in_ but older
    # versions expose .feature_names on the underlying booster.
    booster = None
    if hasattr(loaded, 'get_booster'):
        try:
            booster = loaded.get_booster()
        except Exception:  # noqa: BLE001
            booster = None
    if booster is not None:
        names = getattr(booster, 'feature_names', None)
        if isinstance(names, (list, tuple)) and names and all(isinstance(n, str) for n in names):
            return list(names)

    # sklearn estimators fit with a DataFrame stamp feature_names_in_
    # (since sklearn 1.0). Numpy fits leave it unset → None and caller
    # falls back to the input_example path.
    import numpy as np
    names = getattr(loaded, 'feature_names_in_', None)
    if isinstance(names, np.ndarray) and names.size > 0:
        return [str(n) for n in names.tolist()]
    if isinstance(names, (list, tuple)) and names:
        return [str(n) for n in names]

    return None


def _synthesize_signature_from_names(names: list[str]) -> InferredSignature:
    """Build an InferredSignature from feature names alone — no dtype
    info available, so every input is typed ``double``. Outputs are
    left as a single generic ``prediction`` ColSpec since we can't
    smoke-predict without sample values (CatBoost categorical features
    would reject a synthetic 0.0). The /predict path treats missing
    output schemas as "don't validate" so this is safe.
    """
    return InferredSignature(
        inputs=[
            SignatureField(name=n, type='double', optional=False)
            for n in names
        ],
        outputs=[SignatureField(name='prediction', type='double')],
    )


def _infer_signature(loaded: Any, example_body: Any) -> InferredSignature:
    """Run a smoke predict on the provided example and infer the
    inputs/outputs schema from the resulting dtypes.

    Raises ValueError on any malformed example or predict failure so
    the caller surfaces a clear error code to the user — they told
    us "this is how to call my model" and we want to fail loud if
    the model rejects their own example.
    """
    import pandas as pd
    import numpy as np

    # Expected shape (matches our /predict body convention):
    #   { "instances": [ { col: val, ... }, ... ] }
    if not isinstance(example_body, dict):
        raise ValueError('input_example must be a JSON object')
    instances = example_body.get('instances')
    if not isinstance(instances, list) or not instances:
        raise ValueError("input_example.instances must be a non-empty array")
    if not all(isinstance(row, dict) for row in instances):
        raise ValueError("input_example.instances entries must be JSON objects")

    df = pd.DataFrame(instances)

    # Inputs from the DataFrame's dtypes — preserve column order so
    # the predict request body matches what the model expects.
    inputs: list[SignatureField] = []
    for col_name in df.columns:
        dt = df[col_name].dtype
        kind = dt.kind
        itemsize = getattr(dt, 'itemsize', None)
        inputs.append(SignatureField(
            name=str(col_name),
            type=_pandas_kind_to_mlflow(kind, itemsize),
            # We don't infer optional/required from a single example;
            # default to required (MLflow does the same on infer).
            optional=False,
        ))

    # Run the smoke predict. Adapters expose a sklearn-style predict.
    try:
        raw_out = loaded.predict(df)
    except Exception as err:  # noqa: BLE001
        raise ValueError(f'model.predict on input_example failed: {err}') from err

    # Outputs: collapse to one or more ColSpecs.
    arr = np.asarray(raw_out)
    outputs: list[SignatureField] = []
    if arr.ndim <= 1:
        outputs.append(SignatureField(
            name='prediction',
            type=_pandas_kind_to_mlflow(arr.dtype.kind, getattr(arr.dtype, 'itemsize', None)),
        ))
    else:
        # 2D output (e.g. predict_proba): one column per class.
        # Names are generic since we don't have class labels here.
        n_cols = arr.shape[1]
        cell_type = _pandas_kind_to_mlflow(arr.dtype.kind, getattr(arr.dtype, 'itemsize', None))
        for i in range(n_cols):
            outputs.append(SignatureField(name=f'prediction_{i}', type=cell_type))

    return InferredSignature(inputs=inputs, outputs=outputs)


# ── Error mapping ──────────────────────────────────────────────────


_STATUS_BY_CODE: dict[str, int] = {
    'BAD_REQUEST':            400,
    'DOWNLOAD_REJECTED':      400,
    'INTEGRITY_FAILED':       400,
    'NOT_LOADABLE':           400,
    'UNSUPPORTED_CLASS':      400,
    'INPUT_EXAMPLE_INVALID':  400,
    'URL_EXPIRED':            401,
    'DOWNLOAD_TIMEOUT':       504,
    'NETWORK_ERROR':          502,
    'INTERNAL':               500,
}


def _err(code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=_STATUS_BY_CODE.get(code, 500),
        content=ValidateArtifactError(code=code, message=message).model_dump(),
    )


# ── Handler ────────────────────────────────────────────────────────


@router.post(
    '/validate-artifact',
    response_model=ValidateArtifactResponse,
    dependencies=[Depends(require_token)],
)
async def validate_artifact(body: ValidateArtifactRequest) -> Any:
    log_ctx = {
        'workspace_id': body.workspace_id,
        'model_id': body.model_id,
        'version_id': body.version_id,
        'version': body.version,
    }
    logger.info('validate-artifact start', extra=log_ctx)

    # Scratch dir auto-cleans even on exception paths.
    with tempfile.TemporaryDirectory(prefix='validate-') as tmp:
        target = Path(tmp) / 'model.joblib'

        try:
            result = await download_file_from_signed_url(
                body.artifact_download_url,
                target,
                expected_sha256=body.expected_sha256,
            )
        except SignedDownloadUrlExpired:
            return _err('URL_EXPIRED', 'signed download URL is expired or invalid')
        except DownloadIntegrityError as err:
            return _err('INTEGRITY_FAILED', str(err))
        except DownloadTimeout:
            return _err('DOWNLOAD_TIMEOUT', 'download exceeded the server timeout')
        except DownloadNetworkError as err:
            return _err('NETWORK_ERROR', f'network error: {err}')
        except DownloadRejected as err:
            return _err('DOWNLOAD_REJECTED', f'storage rejected the download: {err}')
        except Exception as err:  # noqa: BLE001
            logger.exception('validate-artifact download crashed', extra=log_ctx)
            return _err('INTERNAL', f'unexpected download error: {err}')

        try:
            loaded = load_model(target)
        except PersistError as err:
            return _err('NOT_LOADABLE', str(err))
        except Exception as err:  # noqa: BLE001
            logger.exception('validate-artifact load crashed', extra=log_ctx)
            return _err('NOT_LOADABLE', f'joblib.load failed: {err}')

        try:
            object_type, algorithm = _detect_algorithm(loaded)
        except Exception:  # noqa: BLE001
            object_type, algorithm = None, None

        if algorithm is None:
            return _err(
                'UNSUPPORTED_CLASS',
                f'class {object_type!r} is not a registered adapter. '
                f'Supported: {sorted(set(_CLASS_FQN_TO_ALGORITHM.values()))!r}',
            )

        # ── Signature inference ───────────────────────────────────
        # Two-tier strategy so users dropping a raw `.pkl` don't have
        # to write an input_example.json by hand:
        #
        #   Tier A (preferred): smoke-predict against a user-provided
        #     input_example.json. Gives both names AND dtypes inferred
        #     from a real predict() run. Failures here are FATAL — the
        #     user is telling us "this is how to call my model".
        #
        #   Tier B (fallback): extract feature names directly from the
        #     loaded estimator (CatBoost feature_names_, sklearn
        #     feature_names_in_, etc.). No dtype info → default to
        #     `double` for everything. Used when no input_example was
        #     attached, so the predict endpoint still has a schema to
        #     enforce instead of throwing 422 on empty signature_inputs.
        signature: InferredSignature | None = None
        if body.input_example_download_url:
            ex_path = Path(tmp) / 'input_example.json'
            try:
                await download_file_from_signed_url(
                    body.input_example_download_url, ex_path,
                )
            except SignedDownloadUrlExpired:
                return _err('URL_EXPIRED', 'input_example signed URL is expired')
            except (DownloadTimeout, DownloadNetworkError, DownloadRejected) as err:
                return _err('NETWORK_ERROR', f'input_example download failed: {err}')
            except Exception as err:  # noqa: BLE001
                logger.exception('input_example download crashed', extra=log_ctx)
                return _err('INTERNAL', f'unexpected input_example error: {err}')

            try:
                import json as _json
                with open(ex_path, 'r', encoding='utf-8') as fh:
                    example_body = _json.load(fh)
            except Exception as err:  # noqa: BLE001
                return _err('INPUT_EXAMPLE_INVALID', f'input_example is not valid JSON: {err}')

            try:
                signature = _infer_signature(loaded, example_body)
            except ValueError as err:
                return _err('INPUT_EXAMPLE_INVALID', str(err))
            except Exception as err:  # noqa: BLE001
                logger.exception('signature inference crashed', extra=log_ctx)
                return _err('INTERNAL', f'signature inference failed: {err}')
        else:
            # Tier B — auto-extract feature names from the estimator.
            # Silent best-effort: a None result simply means the user
            # gets no signature stamped (which the /predict path now
            # tolerates). We do NOT block validation on this.
            try:
                names = _extract_feature_names(loaded)
                if names:
                    signature = _synthesize_signature_from_names(names)
            except Exception:  # noqa: BLE001
                logger.exception('feature-name auto-extract failed', extra=log_ctx)
                # Swallow — auto-extract is opportunistic, not contractual.

        logger.info(
            'validate-artifact ok',
            extra={
                **log_ctx,
                'sha256': result.sha256,
                'bytes': result.bytes_downloaded,
                'object_type': object_type,
                'algorithm': algorithm,
                'signature_inputs': len(signature.inputs) if signature else 0,
                'signature_outputs': len(signature.outputs) if signature else 0,
            },
        )
        return ValidateArtifactResponse(
            sha256=result.sha256,
            bytes_downloaded=result.bytes_downloaded,
            object_type=object_type,
            algorithm=algorithm,
            signature=signature,
        )
