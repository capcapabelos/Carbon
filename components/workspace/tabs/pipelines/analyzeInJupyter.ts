// "Analyze in Jupyter" — shared client helper used by both the post-deploy
// output island (OutputDeployedActions) and the dataset right-click Actions
// menu (PipelineCanvas). Creates (or reuses) a notebook seeded with a
// Dataset.read_table() cell for a dataset and surfaces all success/failure
// feedback via toasts. Returns the navigation target for the caller to hand
// to navigateTo({ type: 'jupyter', ... }), or null when creation failed (a
// toast was already shown). Kept free of navigateTo so it doesn't couple to
// the workspace shell — the caller owns navigation.

import { toast } from 'sonner';
import { buildDatasetReadSnippet, derivePythonVarName } from '@/lib/sdk/snippets';

// Maps server error codes from `POST /api/notebooks` to user-facing strings.
// Unknown codes fall through to the raw server message so this stays
// forward-compat with new error codes added server-side.
const NOTEBOOK_CREATE_ERROR_LABEL: Record<string, string> = {
  HUB_AUTH_FAILED: 'Jupyter Hub rejected your session. Refresh the page and try again — if it persists, the Hub authenticator may need to be reconfigured.',
  HUB_USER_TOKEN_MISSING: 'Could not authenticate to Jupyter Hub. Try signing out and back in.',
  HUB_LOGIN_FAILED: 'Jupyter Hub login failed. Check that the Hub service is reachable.',
  source_dataset_not_found: 'This dataset was deleted before the notebook could be created.',
  no_clerk_token: 'Session expired — refresh the page to continue.',
  provision_failed: 'Jupyter Hub could not spawn a server for this notebook. Check the Hub service health.',
};

export interface JupyterNavTarget {
  notebookId: string;
  label: string;
  defaultTabPath: string | null;
}

export async function createAnalysisNotebook(
  datasetId: string,
  datasetName: string,
): Promise<JupyterNavTarget | null> {
  try {
    // Pre-build the canonical `Dataset.read_table` cell so the .ipynb the
    // user lands on already has a working read — Shift+Enter and the
    // DataFrame is in their kernel (Foundry parity). The server resolves
    // the notebook's project/folder + real name from `fromDatasetId`.
    const seedCellCode = buildDatasetReadSnippet({
      datasetName,
      varName: derivePythonVarName(datasetName, 'ds'),
      format: 'pandas',
    });
    const res = await fetch('/api/notebooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromDatasetId: datasetId, name: datasetName, seedCellCode }),
    });
    if (!res.ok) {
      let serverError: { error?: string; message?: string } = {};
      try { serverError = await res.json(); } catch { /* non-JSON body */ }
      const label = serverError.error && NOTEBOOK_CREATE_ERROR_LABEL[serverError.error];
      toast.error('Could not open in Jupyter', {
        description: label ?? serverError.message ?? `Notebook creation failed (HTTP ${res.status}).`,
        duration: 8000,
      });
      console.error('[Analyze in Jupyter] notebook create failed', res.status, serverError);
      return null;
    }
    const body = await res.json() as {
      notebook?: { id: string; name: string };
      defaultTabPath?: string | null;
      seedError?: string | null;
      /** Set when the server reused an existing notebook with the same name
       *  and appended a new cell instead of creating a duplicate. */
      reused?: boolean;
    };
    if (!body?.notebook?.id) {
      toast.error('Could not open in Jupyter', {
        description: 'The server returned no notebook id. Try again in a moment.',
        duration: 6000,
      });
      console.error('[Analyze in Jupyter] notebook create returned no notebook id');
      return null;
    }
    // Best-effort seed: if the .ipynb write failed (Hub blip), the notebook
    // still exists and is usable — surface a non-fatal toast.
    if (body.seedError) {
      toast.warning(
        body.reused ? 'Could not add a new cell' : 'Notebook created without the seed cell',
        {
          description: body.reused
            ? 'Open the notebook and drop a snippet from the side-panel manually.'
            : 'Use the Datasets side-panel inside the notebook to drop a read snippet.',
          duration: 6000,
        },
      );
    } else if (body.reused) {
      toast.info('Opening existing notebook', {
        description: 'Added a new read cell to the analysis notebook you already have for this dataset.',
        duration: 4500,
      });
    }
    return {
      notebookId: body.notebook.id,
      label: body.notebook.name,
      defaultTabPath: body.defaultTabPath ?? null,
    };
  } catch (err) {
    toast.error('Could not open in Jupyter', {
      description: err instanceof Error ? err.message : 'Network error.',
      duration: 6000,
    });
    console.error('[Analyze in Jupyter] notebook create threw', err);
    return null;
  }
}
