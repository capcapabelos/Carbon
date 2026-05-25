"""node — Python SDK for the Node workspace.

Public surface:

    from node.transforms import Dataset, Column
    from node.transforms import (
        NodeError, NodeAuthError, NodeWorkspaceError,
        DatasetNotFoundError, SchemaMismatchError,
        TransactionConflictError, NodeNetworkError,
        NodeStaleBaseError,
        NodeIdempotencyConflictError, NodeUpgradeRequiredError,
        NodeWorkspaceHealthError,
    )
    from node.transforms import (
        FileBatch,
        WorkspaceHealthReport, WorkspaceHealthCheck,
        workspace_health,
    )

The SDK reads its connection params from the kernel's environment:

    NODE_API_BASE   — base URL of the Node platform (e.g.
                       https://www.nodeworkspace.com)
    NODE_API_TOKEN  — kernel JWT minted by the Hub at spawn time.

These are injected by services/jupyterhub's pre_spawn_hook. User
code does not configure them — by design, the SDK should "just work"
inside any kernel spawned from a Node artifact.

See docs/sdk-v1-contract.md for the full design.
"""

# Public exports re-emitted at the top level so the user can do
# `from node import Dataset` or `from node.transforms import Dataset`
# interchangeably. We prefer the latter in our generated snippets
# for parity with Foundry's `from foundry.transforms import Dataset`.

from node.transforms import (
    Column,
    Dataset,
    DatasetNotFoundError,
    FileBatch,
    FileEntry,
    Files,
    NodeAuthError,
    NodeDeploymentError,
    NodeError,
    NodeIdempotencyConflictError,
    NodeNetworkError,
    NodeStaleBaseError,
    NodeUpgradeRequiredError,
    NodeWorkspaceError,
    NodeWorkspaceHealthError,
    NotAFileDatasetError,
    SchemaMismatchError,
    TransactionConflictError,
    WorkspaceHealthCheck,
    WorkspaceHealthReport,
    workspace_health,
)

__all__ = [
    "Column",
    "Dataset",
    "DatasetNotFoundError",
    "FileBatch",
    "FileEntry",
    "Files",
    "NodeAuthError",
    "NodeDeploymentError",
    "NodeError",
    "NodeIdempotencyConflictError",
    "NodeNetworkError",
    "NodeStaleBaseError",
    "NodeUpgradeRequiredError",
    "NodeWorkspaceError",
    "NodeWorkspaceHealthError",
    "NotAFileDatasetError",
    "SchemaMismatchError",
    "TransactionConflictError",
    "WorkspaceHealthCheck",
    "WorkspaceHealthReport",
    "workspace_health",
]

__version__ = "0.10.0"
