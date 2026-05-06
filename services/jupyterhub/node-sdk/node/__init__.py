"""node — Python SDK for the Node workspace.

Public surface:

    from node.transforms import Dataset, Column
    from node.transforms import (
        NodeError, NodeAuthError, NodeWorkspaceError,
        DatasetNotFoundError, SchemaMismatchError,
        TransactionConflictError, NodeNetworkError,
    )

The SDK reads its connection params from the kernel's environment:

    NODE_API_BASE   — base URL of the Node platform (e.g.
                       https://www.nodeworkspace.com)
    NODE_API_TOKEN  — kernel JWT minted by the Hub at spawn time.

These are injected by services/jupyterhub's pre_spawn_hook. User
code does not configure them — by design, the SDK should "just work"
inside any kernel spawned from a Node artifact.

Phase 0: package shape only — no implementation. See
docs/sdk-v1-contract.md for the full design.
"""

# Public exports re-emitted at the top level so the user can do
# `from node import Dataset` or `from node.transforms import Dataset`
# interchangeably. We prefer the latter in our generated snippets
# for parity with Foundry's `from foundry.transforms import Dataset`.

from node.transforms import (
    Column,
    Dataset,
    DatasetNotFoundError,
    FileEntry,
    Files,
    NodeAuthError,
    NodeDeploymentError,
    NodeError,
    NodeNetworkError,
    NodeWorkspaceError,
    NotAFileDatasetError,
    SchemaMismatchError,
    TransactionConflictError,
)

__all__ = [
    "Column",
    "Dataset",
    "DatasetNotFoundError",
    "FileEntry",
    "Files",
    "NodeAuthError",
    "NodeDeploymentError",
    "NodeError",
    "NodeNetworkError",
    "NodeWorkspaceError",
    "NotAFileDatasetError",
    "SchemaMismatchError",
    "TransactionConflictError",
]

__version__ = "0.1.0"
