# Milestone 2 — Python SDK (`node.ml`)

Implementation guide for the `node.ml` Python SDK. The premise: the data scientist writes Python in the kernel and the ergonomics mirror `node.transforms`. Zero changes to the Hub spawner — the existing JWT covers everything.

---

## Closed decisions

| Decision | Value | Rationale |
|---|---|---|
| API style | Imperative + context manager (`with Run.start()`) | Pythonic, parity with `node.transforms.Transaction`; `__exit__` closes the run automatically |
| Training mode | Synchronous (kernel blocks during `fit`) | Detached jobs are excessive complexity for MVP; acceptable because notebooks already block by nature |
| Metric flushing | Buffered with auto-flush every 100 points + forced flush on `__exit__` | Reduces round-trips without losing durability |
| Adapter set MVP | 4 adapters — Sklearn, XGBoost, PyTorch, Custom | Covers ~90% of real work; the rest can be added on demand |
| Adapter location | Subpackage `node.ml.adapters` with lazy imports | `torch`/`xgboost` are heavy — only what is used gets loaded |
| Idempotency | Server-side via UNIQUE constraints, no client cache | The DB tables already guarantee idempotency where it matters; client stays simple |
| Artifact upload | Single-shot multipart from the SDK to the TS endpoint | The TS handler runs the stage→RPC→move flow (M1); the client doesn't orchestrate it |
| Checksum | SHA-256 computed locally before upload | The handler verifies → end-to-end guarantee |
| HTTP plumbing | Reuse existing `_client.py` | Auth, retries, timeouts already solved for transforms and ontology |
| Composability | `training_dataset='customers'` resolves via `node.transforms` internally | The SDK operates on a single abstraction layer for the user |

---

## 1. Module structure

```
services/jupyterhub/node-sdk/node/
├── transforms.py            # existing (3215 LoC)
├── ontology.py              # M2 of the ontology paradigm (parallel, non-blocking)
├── ml.py                    # NEW — public entry point (~600 LoC)
├── _client.py               # existing — reuse
├── _ml/                     # NEW — private internals
│   ├── __init__.py
│   ├── run.py               # Run class + lifecycle
│   ├── model.py             # Model + ModelVersion classes
│   ├── publish.py           # serialize + upload + register orchestration
│   └── errors.py            # NodeMLError + hierarchy
└── adapters/                # NEW — adapter framework
    ├── __init__.py
    ├── base.py              # Adapter ABC
    ├── sklearn.py           # SklearnAdapter
    ├── xgboost.py           # XGBoostAdapter
    ├── pytorch.py           # PyTorchAdapter
    └── custom.py            # CustomAdapter
```

`node/ml.py` is just re-exports of the `_ml/` and `adapters/` subpackages. Keep the facade clean for discoverability: `from node.ml import ...`.

---

## 2. Public API surface

```python
# What the data scientist imports
from node.ml import (
    # Lifecycle
    Run,                      # context manager for training runs
    Experiment,               # logical grouping (optional)
    # Registry access
    Model,                    # Model.get / Model.list / Model.publish
    ModelVersion,             # representation of a specific version
    # Adapters
    SklearnAdapter,
    XGBoostAdapter,
    PyTorchAdapter,
    CustomAdapter,
    # Errors
    NodeMLError,
    ModelNotFoundError,
    VersionNotPublishedError,
    ChecksumMismatchError,
    ArtifactTooLargeError,
)
```

Don't expose anything else publicly. If the data scientist has to import from `node.ml._ml.*`, something's wrong.

---

## 3. Adapter framework

The adapter is the contract between a trained model and the registry. It has three responsibilities:

| Responsibility | Method | When it's called |
|---|---|---|
| Serialize to bytes | `serialize() -> bytes` | On publish (kernel) |
| Describe the I/O contract | `schema() -> dict` | On publish — stored in DB |
| Reconstruct + predict | `deserialize(bytes)` + `predict(input)` | On serving (M5) |

`base.py`:

```python
from abc import ABC, abstractmethod
from typing import Any

class Adapter(ABC):
    """Contract between a trained model and the registry."""

    # Identifier — written to ml_model_versions.adapter_class
    adapter_class: str = ''
    framework_hint: str = 'custom'

    @abstractmethod
    def serialize(self) -> bytes: ...

    @abstractmethod
    def schema(self) -> dict: ...

    @abstractmethod
    def predict(self, input: Any) -> Any: ...

    @classmethod
    @abstractmethod
    def deserialize(cls, data: bytes) -> 'Adapter': ...
```

`sklearn.py`:

```python
import pickle
from .base import Adapter

class SklearnAdapter(Adapter):
    adapter_class = 'SklearnAdapter'
    framework_hint = 'sklearn'

    def __init__(self, model):
        self.model = model

    def serialize(self) -> bytes:
        return pickle.dumps(self.model)

    def schema(self) -> dict:
        feats = list(getattr(self.model, 'feature_names_in_', []))
        return {
            'input': {
                'type': 'array',
                'shape': [None, getattr(self.model, 'n_features_in_', None)],
                'features': feats or None,
            },
            'output': {
                'type': 'array',
                'shape': [None],
                'classes': self._classes(),
            },
        }

    def _classes(self):
        return list(self.model.classes_) if hasattr(self.model, 'classes_') else None

    def predict(self, input):
        return self.model.predict(input)

    @classmethod
    def deserialize(cls, data: bytes) -> 'SklearnAdapter':
        return cls(pickle.loads(data))
```

`pytorch.py` and `xgboost.py` follow the same pattern with their native serialization. `pytorch.py` supports both `state_dict` and TorchScript trace if an `example_input` is passed.

`custom.py` for escapes:

```python
class CustomAdapter(Adapter):
    """For models that don't fit the standard adapters.
    
    The user provides serialize/deserialize callables and an explicit
    schema. Useful for inference wrappers with custom logic
    (post-processing, ensembling, prompt templates, etc.).
    """
    adapter_class = 'CustomAdapter'
    framework_hint = 'custom'

    def __init__(self, model, *, serialize_fn, deserialize_fn,
                 predict_fn=None, schema=None):
        self.model = model
        self._serialize = serialize_fn
        self._deserialize = deserialize_fn
        self._predict = predict_fn or model.predict
        self._schema = schema or {}

    def serialize(self):
        return self._serialize(self.model)
    # ... etc
```

These 4 adapters are client-side (kernel). The memory mentions "12 adapters" which are likely server-side (PR6 serving). The `adapter_class` identifier is the shared contract — what gets serialized here, the server deserializes with the parallel implementation. Exact reconciliation is M5 work.

---

## 4. Run lifecycle

`_ml/run.py`:

```python
class Run:
    """Context manager for a training run.
    
    Buffers params/metrics in memory, flushes on auto-trigger or
    on context exit. Status flips to 'failed' if an exception
    propagates out of the with block.
    """

    METRIC_BUFFER_MAX = 100

    def __init__(self, run_id, workspace_id, client):
        self.id = run_id
        self.workspace_id = workspace_id
        self._client = client
        self._params = {}
        self._tags = {}
        self._metrics_buffer = []
        self._closed = False

    @classmethod
    def start(cls, *, experiment=None, name=None, description=None,
              tags=None, _client=None) -> 'Run':
        client = _client or _get_default_client()
        # Server picks branch_id + notebook_id from JWT claims —
        # transparent to the SDK consumer.
        resp = client.post('/api/sdk/v1/ml/runs', json={
            'experimentName': experiment,
            'name': name,
            'description': description,
            'tags': tags or {},
        })
        return cls(resp['run']['id'], resp['run']['workspaceId'], client)

    def log_param(self, key: str, value):
        self._params[str(key)] = str(value)

    def log_params(self, mapping: dict):
        for k, v in mapping.items():
            self.log_param(k, v)

    def log_metric(self, key: str, value: float, step: int = None):
        self._metrics_buffer.append({
            'key': str(key),
            'value': float(value),
            'step': step,
        })
        if len(self._metrics_buffer) >= self.METRIC_BUFFER_MAX:
            self._flush_metrics()

    def log_tag(self, key: str, value: str = None):
        self._tags[str(key)] = str(value) if value is not None else None

    def finalize(self, status='finished'):
        if self._closed:
            return
        self._flush_all()
        self._client.post(f'/api/sdk/v1/ml/runs/{self.id}/finalize', json={
            'status': status,
        })
        self._closed = True

    def _flush_all(self):
        if self._params:
            self._client.post(f'/api/sdk/v1/ml/runs/{self.id}/params', json={
                'params': self._params,
            })
            self._params = {}
        if self._tags:
            self._client.post(f'/api/sdk/v1/ml/runs/{self.id}/tags', json={
                'tags': self._tags,
            })
            self._tags = {}
        self._flush_metrics()

    def _flush_metrics(self):
        if not self._metrics_buffer:
            return
        self._client.post(f'/api/sdk/v1/ml/runs/{self.id}/metrics/batch', json={
            'metrics': self._metrics_buffer,
        })
        self._metrics_buffer = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        status = 'failed' if exc_type else 'finished'
        try:
            self.finalize(status=status)
        except Exception:
            # Don't shadow the original exception
            pass
        return False  # don't swallow
```

Typical usage pattern:

```python
with ml.Run.start(experiment='churn-q4', name='rf-baseline') as run:
    df = t.Dataset.get('customers').read_table()
    X, y = df[feats], df['churned']

    run.log_params({'n_estimators': 200, 'max_depth': 10})

    clf = RandomForestClassifier(n_estimators=200, max_depth=10).fit(X, y)

    for i, score in enumerate(cv_scores):
        run.log_metric('cv_auc', score, step=i)

    run.log_metric('test_auc', 0.87)

    version = ml.Model.publish(
        ml.SklearnAdapter(clf),
        name='churn-classifier',
        run=run,
        training_dataset='customers',
        metrics={'auc': 0.87, 'accuracy': 0.85},
    )
```

---

## 5. `Model` + `ModelVersion`

`_ml/model.py`:

```python
class Model:
    """Registry-side representation of a model identity.
    
    Use Model.get() / Model.list() for discovery, Model.publish()
    to register a new version.
    """

    def __init__(self, data: dict, client):
        self.id = data['id']
        self.name = data['name']
        self.workspace_id = data['workspaceId']
        self.framework_hint = data.get('frameworkHint')
        self.status = data['status']
        self._client = client
        self._raw = data

    @classmethod
    def get(cls, name: str, *, version: int = None, alias: str = None,
            _client=None) -> 'ModelVersion':
        """Fetch a specific version of a model.
        
        Resolution order: alias > version > latest published.
        """
        if version is not None and alias is not None:
            raise ValueError("specify version OR alias, not both")
        client = _client or _get_default_client()

        params = {}
        if alias:
            params['alias'] = alias
        elif version is not None:
            params['version'] = version
        # else: server returns latest published

        resp = client.get(f'/api/sdk/v1/ml/models/{name}/resolve', params=params)
        return ModelVersion(resp, client)

    @classmethod
    def list(cls, *, status: str = None, framework: str = None,
             search: str = None, _client=None) -> list['Model']:
        client = _client or _get_default_client()
        params = {k: v for k, v in {
            'status': status,
            'framework': framework,
            'search': search,
        }.items() if v}
        resp = client.get('/api/sdk/v1/ml/models', params=params)
        return [cls(m, client) for m in resp['models']]

    @classmethod
    def publish(cls, adapter, *, name, run=None, description=None,
                training_dataset=None, validation_dataset=None,
                test_dataset=None, metrics=None, metadata=None,
                _client=None) -> 'ModelVersion':
        from .publish import publish_artifact
        return publish_artifact(
            adapter,
            name=name,
            run=run,
            description=description,
            training_dataset=training_dataset,
            validation_dataset=validation_dataset,
            test_dataset=test_dataset,
            metrics=metrics,
            metadata=metadata,
            client=_client or _get_default_client(),
        )


class ModelVersion:
    """A specific version of a model — the predictable artifact."""

    def __init__(self, data: dict, client):
        self.id = data['id']
        self.model_id = data['modelId']
        self.model_name = data.get('modelName') or data.get('name')
        self.version_number = data['versionNumber']
        self.adapter_class = data['adapterClass']
        self.status = data['status']
        self._client = client
        self._raw = data

    def predict(self, input, *, alias: str = None):
        """Convenience: forward to the serving endpoint.
        
        If alias provided, uses /predict/<name>@<alias>; otherwise
        targets this exact version_id.
        """
        # Calls /api/ml/predict/<name>[@alias] (the existing PR6
        # endpoint, wired in M5).
        target = f'{self.model_name}@{alias}' if alias else f'{self.model_name}/v{self.version_number}'
        return self._client.post(f'/api/ml/predict/{target}', json={'input': input})

    def __repr__(self):
        return f'<ModelVersion {self.model_name}:v{self.version_number} ({self.adapter_class})>'
```

---

## 6. Publish orchestration

`_ml/publish.py` carries the most logic.

```python
import hashlib, json
from typing import Any

def publish_artifact(adapter, *, name, run=None, description=None,
                     training_dataset=None, validation_dataset=None,
                     test_dataset=None, metrics=None, metadata=None,
                     client) -> 'ModelVersion':
    from .model import ModelVersion
    
    # 1. Serialize
    artifact_bytes = adapter.serialize()
    
    # 2. Checksum
    sha256 = hashlib.sha256(artifact_bytes).hexdigest()
    
    # 3. Upload + register in a single multipart request to the TS handler.
    #    The handler runs the stage → RPC → move flow atomically.
    meta = {
        'adapterClass':     adapter.adapter_class,
        'frameworkHint':    adapter.framework_hint,
        'description':      description,
        'schemaInput':      adapter.schema().get('input', {}),
        'schemaOutput':     adapter.schema().get('output', {}),
        'metadata':         metadata or {},
        'artifactChecksum': sha256,
        'runId':            run.id if run else None,
    }
    resp = client.post_multipart(
        f'/api/sdk/v1/ml/models/{name}/versions',
        files={'artifact': ('model.bin', artifact_bytes, 'application/octet-stream')},
        data={'metadata': json.dumps(meta)},
    )
    version_id = resp['version']['id']

    # 4. Optional lineage. Resolves dataset_id + txn_id via node.transforms
    #    so the data scientist passes 'customers' and we translate.
    if training_dataset or validation_dataset or test_dataset:
        from node.transforms import Dataset as _Dataset
        for ds_ref, role in [(training_dataset, 'training'),
                             (validation_dataset, 'validation'),
                             (test_dataset, 'test')]:
            if not ds_ref:
                continue
            ds = _Dataset.get(ds_ref)
            client.post(f'/api/sdk/v1/ml/versions/{version_id}/lineage', json={
                'datasetId':    ds._id,
                'datasetTxnId': ds._current_txn_id,  # branch-aware via node.transforms
                'role':         role,
            })

    # 5. Summary metrics → evaluations registered on the version.
    if metrics:
        for metric_name, metric_value in metrics.items():
            client.post(f'/api/sdk/v1/ml/versions/{version_id}/evaluations', json={
                'metricName':  metric_name,
                'metricValue': metric_value,
            })

    return ModelVersion(resp['version'], client)
```

The trick with `training_dataset='customers'`: the data scientist thinks in names, not UUIDs. The function resolves via `node.transforms.Dataset.get(ref)` to obtain `dataset_id` + `current_transaction_id`. This also captures the correct branch automatically because `node.transforms` already respects the JWT `br` claim. A single line yields correct lineage + branch provenance.

---

## 7. Error mapping

`_ml/errors.py`:

```python
class NodeMLError(Exception):
    """Base for all node.ml errors."""
    code: str = 'INTERNAL_ERROR'
    
    def __init__(self, code=None, message='', details=None):
        self.code = code or type(self).code
        self.message = message
        self.details = details or {}
        super().__init__(f'{self.code}: {message}')

class ModelNotFoundError(NodeMLError):              code = 'MODEL_NOT_FOUND'
class ModelNotActiveError(NodeMLError):             code = 'MODEL_NOT_ACTIVE'
class VersionNotFoundError(NodeMLError):            code = 'VERSION_NOT_FOUND'
class VersionNotPublishedError(NodeMLError):        code = 'VERSION_NOT_PUBLISHED'
class VersionHasAliasesError(NodeMLError):          code = 'VERSION_HAS_ALIASES'
class RunNotFoundError(NodeMLError):                code = 'RUN_NOT_FOUND'
class ArtifactTooLargeError(NodeMLError):           code = 'ARTIFACT_TOO_LARGE'
class ChecksumMismatchError(NodeMLError):           code = 'ARTIFACT_CHECKSUM_MISMATCH'
class WorkspaceMismatchError(NodeMLError):          code = 'WORKSPACE_MISMATCH'
class InvalidInputError(NodeMLError):               code = 'INVALID_INPUT'

_CODE_TO_EXCEPTION = {cls.code: cls for cls in [
    ModelNotFoundError, ModelNotActiveError, VersionNotFoundError,
    VersionNotPublishedError, VersionHasAliasesError, RunNotFoundError,
    ArtifactTooLargeError, ChecksumMismatchError, WorkspaceMismatchError,
    InvalidInputError,
]}

def raise_from_response(resp):
    body = resp.json()
    code = body.get('error', 'INTERNAL_ERROR')
    cls = _CODE_TO_EXCEPTION.get(code, NodeMLError)
    raise cls(code=code, message=body.get('message', ''), details=body.get('details'))
```

`_client.py` (already exists) hooks `raise_from_response` on any response with status >= 400 that has `error` in the body. It already does this for `node.transforms` — just register the `node.ml` mapper.

---

## 8. Composability with `node.transforms`

Three intersection points:

- **Reading data for training** — the data scientist uses `node.transforms.Dataset` directly. `node.ml` stays out.
- **Lineage resolution** — `Model.publish(training_dataset='customers')` internally uses `node.transforms.Dataset.get('customers')` to resolve `name → id + txn_id`.
- **Branch awareness** — fully transparent. The JWT carries `br`. `node.transforms` already respects that claim. When publishing a model, the `dataset_txn_id` resolved by transforms points to the correct branch snapshot, and that lands in `ml_model_training_data.dataset_txn_id`. The system composes itself, no explicit logic needed.

`node.ml` doesn't replicate anything from `node.transforms`. It composes.

---

## 9. Tests

Suggested structure — match the framework already used by `node.transforms`:

```
services/jupyterhub/node-sdk/tests/
├── test_transforms.py   # existing
├── test_ontology.py     # M2 ontology
├── test_ml.py           # NEW
└── test_ml_adapters.py  # NEW — isolated tests per adapter
```

Critical tests:

| Category | Test |
|---|---|
| Adapter unit | Each adapter: `serialize()` + `deserialize()` roundtrip preserves predictions |
| Run lifecycle | `with Run.start()` flushes params/metrics on `__exit__` |
| Run failure | Exception inside the `with` → run terminates with `status='failed'` |
| Publish E2E | Mock server: publish calls register + lineage + evals in order |
| Checksum | Tamper bytes after hashing → server rejects with `ARTIFACT_CHECKSUM_MISMATCH` |
| Composability | `Model.publish(training_dataset='X')` resolves correctly via transforms |
| Idempotency | Re-`log_metric` with the same `(run, key, step)` is server-side idempotent |
| Error mapping | 404 → `ModelNotFoundError`, 422 → `ChecksumMismatchError`, etc. |

Real E2E smoke test from a staging kernel — train, publish, predict, verify lineage in `healthz`. Same model as milestone 5 of branches (real E2E at the end).

---

## 10. Versioning + packaging

Bump `node-sdk`:

```
v0.5.0 → v0.7.0
                 (v0.6.0 reserved for node.ontology — parallel)
```

If ontology and ml ship the same cycle, alternative plan: `v0.7.0` with both. Decide based on which milestone closes first.

Structured changelog:

```
## v0.7.0 — 2026-XX-XX

### Added
- `node.ml` module: training run tracking + model registry + adapter framework
- 4 adapters: SklearnAdapter, XGBoostAdapter, PyTorchAdapter, CustomAdapter
- `Run` context manager with auto-flush of params/metrics on exit
- `Model.publish()` with optional lineage and metrics → evaluations mapping
- Branch-aware lineage capture via composability with `node.transforms`

### Dependencies
- Optional: scikit-learn (only if SklearnAdapter is imported)
- Optional: xgboost (only if XGBoostAdapter is imported)
- Optional: torch (only if PyTorchAdapter is imported)
```

Optional dependencies are critical: `pip install node-sdk` must not pull PyTorch. Each adapter import is lazy: `import torch` inside `serialize()`, not top-level.

`setup.py` / `pyproject.toml` `extras_require`:

```toml
[project.optional-dependencies]
sklearn = ["scikit-learn>=1.0"]
xgboost = ["xgboost>=2.0"]
pytorch = ["torch>=2.0"]
all-ml  = ["scikit-learn>=1.0", "xgboost>=2.0", "torch>=2.0"]
```

Install with `pip install node-sdk[sklearn]` or `pip install node-sdk[all-ml]` as needed. Standard Python convention.
