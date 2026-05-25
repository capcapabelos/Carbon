'use client';

import React, { useCallback, useState } from 'react';
import { toast } from 'sonner';
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────────
// ExperimentsTab — empty-state scaffolding for the Experiments top
// tab. Two columns:
//   • Left sidebar: branch picker + "No experiments available" empty.
//   • Right pane:   "Visualize training metrics" card with two
//                   accordions (Log metrics — expanded by default,
//                   View metrics — collapsed).
//
// The Python snippet inside Log metrics uses inline syntax highlighting
// to match Foundry's visual cue (keywords blue, strings green, comments
// italic grey, etc.). The Code Repositories / Jupyter sub-tabs swap
// the snippet via local state.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  branchName?: string;
}

type SnippetSurface = 'code-repos' | 'jupyter';

export default function ExperimentsTab({ branchName = 'master' }: Props) {
  return (
    <div className={e.expTab}>

      {/* ── Sidebar ── */}
      <aside className={e.expSidebar}>
        <div className={e.expSidebarHeader}>
          <span className={e.expSidebarLabel}>All experiments from</span>
          <div className={e.expSidebarBranchRow}>
            <button type="button" className={e.expBranchPill}>
              <BranchIcon />
              <span>{branchName}</span>
              <ChevronDown />
            </button>
          </div>
        </div>

        <div className={e.expSidebarEmpty}>
          <MountainIcon size={56} className={e.expSidebarEmptyIcon} />
          <span className={e.expSidebarEmptyText}>
            No experiments available on this branch
          </span>
        </div>
      </aside>

      {/* ── Main pane ── */}
      <main className={e.expMain}>
        <VisualizeTrainingMetricsCard />
      </main>

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// "Visualize training metrics" card
// ─────────────────────────────────────────────────────────────────────

function VisualizeTrainingMetricsCard() {
  const [surface, setSurface] = useState<SnippetSurface>('code-repos');

  return (
    <div className={e.expVisCard}>
      <div className={e.expVisHeader}>
        <div className={e.expVisHeaderTop}>
          <h3 className={e.expVisTitle}>Visualize training metrics</h3>
          <a
            className={e.expVisLearnMore}
            href="#"
            onClick={(ev) => ev.preventDefault()}
          >
            Learn more
            <ExternalLinkIcon />
          </a>
        </div>
        <p className={e.expVisDesc}>
          You can now visualize and compare model training metadata, parameters and metrics
          across multiple training runs.
        </p>
      </div>

      {/* Log metrics — expanded by default */}
      <details className={e.expAcc} open>
        <summary className={e.expAccSummary}>
          <span>Log metrics</span>
          <span className={e.expAccChevron}><ChevronDown /></span>
        </summary>

        <div className={e.expAccBody}>
          <p className={e.expAccBodyDesc}>
            Log metrics from a training job using the{' '}
            <span className={e.expCodeChip}>Experiment</span> class in{' '}
            <span className={e.expCodeChip}>palantir_models</span>. You can log
            hyperparameters like learning rate and time series metrics like test
            accuracy over time.
          </p>

          {/* Surface switcher */}
          <div className={e.expSubTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={surface === 'code-repos'}
              className={`${e.expSubTab} ${surface === 'code-repos' ? e.expSubTabActive : ''}`}
              onClick={() => setSurface('code-repos')}
            >
              Code Repositories
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={surface === 'jupyter'}
              className={`${e.expSubTab} ${surface === 'jupyter' ? e.expSubTabActive : ''}`}
              onClick={() => setSurface('jupyter')}
            >
              Jupyter<sup>®</sup> Code Workspace
            </button>
          </div>

          <CodeSnippet surface={surface} />
        </div>
      </details>

      {/* View metrics — collapsed */}
      <details className={e.expAcc}>
        <summary className={e.expAccSummary}>
          <span>View metrics</span>
          <span className={e.expAccChevron}><ChevronDown /></span>
        </summary>
        <div className={e.expAccBody}>
          <p className={e.expAccBodyDesc}>
            Once you log metrics from a training run, they appear here as a comparison
            view across runs (latest first).
          </p>
        </div>
      </details>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Code snippet (Python, syntax-highlighted inline)
// ─────────────────────────────────────────────────────────────────────

function CodeSnippet({ surface }: { surface: SnippetSurface }) {
  const handleCopy = useCallback(async () => {
    const plain = surface === 'code-repos'
      ? CODE_REPOS_SNIPPET_PLAIN
      : JUPYTER_SNIPPET_PLAIN;
    try {
      await navigator.clipboard.writeText(plain);
      toast.success('Snippet copied', { duration: 1500 });
    } catch {
      toast.error('Could not copy', {
        description: 'Clipboard access denied by the browser.',
      });
    }
  }, [surface]);

  return (
    <div className={e.expCodeWrap}>
      <div className={e.expCodeHeader}>
        <span className={e.expCodeHeaderLabel}>Code snippet</span>
        <button type="button" className={e.expCodeCopyBtn} onClick={handleCopy} aria-label="Copy snippet">
          <CopyIcon />
        </button>
      </div>
      <pre className={e.expCodeBody}>
        <code>
          {surface === 'code-repos' ? <CodeReposSnippet /> : <JupyterSnippet />}
        </code>
      </pre>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Snippet content (split: JSX with highlight spans + plain text for copy)
// ─────────────────────────────────────────────────────────────────────

const CODE_REPOS_SNIPPET_PLAIN = `from transforms.api import transform
from palantir_models.transforms import ModelOutput
from model_adapter import ExampleModelAdapter

@transform(
    model_output=ModelOutput("/path/to/model")
)
def compute(model_output):
    experiment = model_output.create_experiment(name="my-experiment")

    # log parameters
    experiment.log_param("learning_rate", 0.01)
    experiment.log_param("num_epochs", 10)

    # log metrics
    experiment.log_metric("train/loss", 1.5)
    experiment.log_metric("train/accuracy", 0.99)
    experiment.log_metric("test/loss", 1.5, step=100)

    # publish the experiment alongside the model
    model_output.publish(ExampleModelAdapter(trained_model), experiment=experiment)
`;

function CodeReposSnippet() {
  return (
    <>
      <span className={e.expPyKw}>from</span>{' '}transforms.api{' '}<span className={e.expPyKw}>import</span>{' '}transform{'\n'}
      <span className={e.expPyKw}>from</span>{' '}palantir_models.transforms{' '}<span className={e.expPyKw}>import</span>{' '}ModelOutput{'\n'}
      <span className={e.expPyKw}>from</span>{' '}model_adapter{' '}<span className={e.expPyKw}>import</span>{' '}ExampleModelAdapter{'\n'}
      {'\n'}
      <span className={e.expPyDec}>@transform</span>(<br />
      {'    '}model_output=ModelOutput(<span className={e.expPyStr}>&quot;/path/to/model&quot;</span>){'\n'}
      ){'\n'}
      <span className={e.expPyKw}>def</span> <span className={e.expPyFn}>compute</span>(model_output):{'\n'}
      {'    '}experiment = model_output.create_experiment(name=<span className={e.expPyStr}>&quot;my-experiment&quot;</span>){'\n'}
      {'\n'}
      {'    '}<span className={e.expPyCmt}># log parameters</span>{'\n'}
      {'    '}experiment.log_param(<span className={e.expPyStr}>&quot;learning_rate&quot;</span>, <span className={e.expPyNum}>0.01</span>){'\n'}
      {'    '}experiment.log_param(<span className={e.expPyStr}>&quot;num_epochs&quot;</span>, <span className={e.expPyNum}>10</span>){'\n'}
      {'\n'}
      {'    '}<span className={e.expPyCmt}># log metrics</span>{'\n'}
      {'    '}experiment.log_metric(<span className={e.expPyStr}>&quot;train/loss&quot;</span>, <span className={e.expPyNum}>1.5</span>){'\n'}
      {'    '}experiment.log_metric(<span className={e.expPyStr}>&quot;train/accuracy&quot;</span>, <span className={e.expPyNum}>0.99</span>){'\n'}
      {'    '}experiment.log_metric(<span className={e.expPyStr}>&quot;test/loss&quot;</span>, <span className={e.expPyNum}>1.5</span>, step=<span className={e.expPyNum}>100</span>){'\n'}
      {'\n'}
      {'    '}<span className={e.expPyCmt}># publish the experiment alongside the model</span>{'\n'}
      {'    '}model_output.publish(ExampleModelAdapter(trained_model), experiment=experiment){'\n'}
    </>
  );
}

const JUPYTER_SNIPPET_PLAIN = `from palantir_models import Experiment

experiment = Experiment(name="my-experiment")

# log parameters
experiment.log_param("learning_rate", 0.01)
experiment.log_param("num_epochs", 10)

# log metrics
experiment.log_metric("train/loss", 1.5)
experiment.log_metric("train/accuracy", 0.99)
experiment.log_metric("test/loss", 1.5, step=100)
`;

function JupyterSnippet() {
  return (
    <>
      <span className={e.expPyKw}>from</span>{' '}palantir_models{' '}<span className={e.expPyKw}>import</span>{' '}Experiment{'\n'}
      {'\n'}
      experiment = Experiment(name=<span className={e.expPyStr}>&quot;my-experiment&quot;</span>){'\n'}
      {'\n'}
      <span className={e.expPyCmt}># log parameters</span>{'\n'}
      experiment.log_param(<span className={e.expPyStr}>&quot;learning_rate&quot;</span>, <span className={e.expPyNum}>0.01</span>){'\n'}
      experiment.log_param(<span className={e.expPyStr}>&quot;num_epochs&quot;</span>, <span className={e.expPyNum}>10</span>){'\n'}
      {'\n'}
      <span className={e.expPyCmt}># log metrics</span>{'\n'}
      experiment.log_metric(<span className={e.expPyStr}>&quot;train/loss&quot;</span>, <span className={e.expPyNum}>1.5</span>){'\n'}
      experiment.log_metric(<span className={e.expPyStr}>&quot;train/accuracy&quot;</span>, <span className={e.expPyNum}>0.99</span>){'\n'}
      experiment.log_metric(<span className={e.expPyStr}>&quot;test/loss&quot;</span>, <span className={e.expPyNum}>1.5</span>, step=<span className={e.expPyNum}>100</span>){'\n'}
    </>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function BranchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4" cy="3" r="1.5" />
      <circle cx="4" cy="13" r="1.5" />
      <circle cx="12" cy="6" r="1.5" />
      <path d="M4 5v6M4 11c0-3 8-3 8-5" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function MountainIcon({ size = 56, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" className={className} aria-hidden="true">
      <path d="M22 22 L34 38 L42 30 L58 52 L6 52 Z" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13L13 3M7 3h6v6" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="5" width="9" height="9" rx="1" />
      <path d="M3 11V3a1 1 0 0 1 1-1h7" />
    </svg>
  );
}
