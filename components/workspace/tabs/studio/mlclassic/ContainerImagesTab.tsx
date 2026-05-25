'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import c from './containerImages.module.css';
import CreateModelVersionModal from './CreateModelVersionModal';

// ─────────────────────────────────────────────────────────────────────
// ContainerImagesTab — UI-only scaffolding for the container paradigm.
//
// Two sections (mirrors Foundry's "Container images" tab):
//   1. Push image to container registry for this model
//      → Generate-token row + bash instructions block
//   2. Configure container images
//      → "Available container images (n)" with empty state
//
// The token mint is cosmetic for now (real signed registry tokens land
// with the push pipeline). The shape matches a JWT — header.payload.sig
// — so the snippet renders exactly like the production output.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
}

const REGISTRY_HOST = 'cremini-container-registry.palantirfoundry.com';

/** 6-hour token TTL — same as the screenshot ("valid for 359 minutes"). */
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

/** Foundry-style RID for cosmetic display in the registry instructions
 *  block. Stable per modelNameOrId so refreshes don't re-render with a
 *  different value. */
function ridFor(modelId: string): string {
  return `ri.models.main.model.${modelId}`;
}

/** base64url-encode a UTF-8 string (no padding, +→-, /→_). */
function b64url(input: string): string {
  return btoa(input)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/** N random bytes as a standard base64 string (with padding). Used for
 *  the opaque id-like fields inside the payload (`jti`, `sub`, `org`,
 *  `plntr`) so they read like real opaque identifiers. */
function randomB64(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

/** N random bytes as base64url (no padding). Used for the signature. */
function randomB64Url(byteLen: number): string {
  return b64url(
    Array.from(crypto.getRandomValues(new Uint8Array(byteLen)))
      .map((b) => String.fromCharCode(b))
      .join(''),
  );
}

/** Mint a JWT-shaped registry token. Header + payload are real JSON
 *  base64url-encoded; the signature is random bytes (the real signing
 *  happens server-side once the registry mint endpoint is wired). */
function mintToken(): { token: string; expiresAt: number } {
  const expSec = Math.floor((Date.now() + TOKEN_TTL_MS) / 1000);
  const header = { plntr: randomB64(16), alg: 'ES256' };
  const payload = {
    jti: randomB64(16),
    sub: randomB64(16),
    exp: expSec,
    org: randomB64(16),
  };
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const s = randomB64Url(64);
  return { token: `${h}.${p}.${s}`, expiresAt: expSec * 1000 };
}

export default function ContainerImagesTab({ modelNameOrId }: Props) {
  const [token, setToken] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [now, setNow] = useState<number>(() => Date.now());
  const [createOpen, setCreateOpen] = useState(false);

  // Plaintext token is treated as a secret — held in a ref-mirror so
  // dev tools snapshots don't trivially leak it through React state
  // dumps. (We still keep `token` in state for re-renders; the ref is
  // an extra read-channel for the copy-to-clipboard handler.)
  const tokenRef = useRef<string>('');

  const repository = useMemo(() => ridFor(modelNameOrId), [modelNameOrId]);
  const tokenDisplay = token || '';
  const hasToken = !!token;

  const minutesLeft = hasToken
    ? Math.max(0, Math.ceil((expiresAt - now) / 60000))
    : 0;
  const tokenExpired = hasToken && now >= expiresAt;

  // Drive the countdown re-render once a second while a token is live.
  useEffect(() => {
    if (!hasToken) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasToken]);

  const handleGenerate = useCallback(() => {
    const minted = mintToken();
    tokenRef.current = minted.token;
    setToken(minted.token);
    setExpiresAt(minted.expiresAt);
    setNow(Date.now());
  }, []);

  const handleCopyToken = useCallback(async () => {
    if (!tokenRef.current) return;
    try {
      await navigator.clipboard.writeText(tokenRef.current);
      toast.success('Token copied to clipboard', { duration: 2000 });
    } catch {
      toast.error('Could not copy token');
    }
  }, []);

  const handleCopyInstructions = useCallback(async () => {
    const tokenForSnippet = tokenRef.current || '<GENERATED_TOKEN>';
    const snippet = [
      `export REPOSITORY=${repository}`,
      `export TOKEN=${tokenForSnippet}`,
      `echo "$TOKEN" | docker login -u "$REPOSITORY" --password-stdin ${REGISTRY_HOST}`,
      `docker tag example-package:<TAG-or-DIGEST> ${REGISTRY_HOST}/example-package:<TAG-or-DIGEST>`,
      `docker push ${REGISTRY_HOST}/example-package:<TAG-or-DIGEST>`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(snippet);
      toast.success('Instructions copied to clipboard', { duration: 2000 });
    } catch {
      toast.error('Could not copy instructions');
    }
  }, [repository]);

  return (
    <div className={c.tab}>

      {/* ── Section 1: Push image to container registry ── */}
      <div className={c.section}>
        <h3 className={c.sectionTitle}>Push image to container registry for this model</h3>
        <p className={c.sectionDesc}>
          Open your preferred CLI and push your container images using the following commands.
        </p>

        <div className={`${c.card} ${c.cardPadded}`}>
          <div>
            <h4 className={c.tokenBlockTitle}>Generate a token to begin</h4>
            <p className={c.tokenBlockSubtitle}>
              The commands in the instructions will update with your token automatically
            </p>
          </div>

          <div className={c.tokenRow}>
            <input
              type="text"
              className={c.tokenInput}
              value={tokenDisplay}
              placeholder="Generate a token to begin..."
              readOnly
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className={c.tokenIconBtn}
              onClick={handleCopyToken}
              disabled={!hasToken}
              aria-label="Copy token"
              title="Copy token"
            >
              <ClipboardIcon />
            </button>
            <button
              type="button"
              className={c.tokenBtn}
              onClick={handleGenerate}
              disabled={hasToken && !tokenExpired}
            >
              Generate token
            </button>
          </div>

          {hasToken && !tokenExpired && (
            <p className={c.tokenValidity}>
              The token is valid for {minutesLeft} {minutesLeft === 1 ? 'minute' : 'minutes'}.
            </p>
          )}
          {hasToken && tokenExpired && (
            <p className={c.tokenValidityExpired}>
              This token has expired. Generate a new one to continue.
            </p>
          )}

          <div className={c.instructionsHeader}>
            <span className={c.instructionsTitle}>Instructions</span>
            <a
              className={c.instructionsLink}
              href="https://docs.docker.com/reference/cli/docker/image/push/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Learn how to push from docker
            </a>
          </div>

          <div className={c.codeBlockWrap}>
            <pre className={c.codeBlock}>
              <code>
                <span className={c.kw}>export</span>{' '}REPOSITORY=<span className={c.str}>{repository}</span>{'\n'}
                <span className={c.kw}>export</span>{' '}TOKEN=<span className={c.ph}>{tokenDisplay || '<GENERATED_TOKEN>'}</span>{'\n'}
                <span className={c.kw}>echo</span>{' '}<span className={c.str}>{'"$TOKEN"'}</span>{' | '}
                docker login -u <span className={c.str}>{'"$REPOSITORY"'}</span>{' '}--password-stdin {REGISTRY_HOST}{'\n'}
                docker tag example-package:<span className={c.ph}>{'<TAG-or-DIGEST>'}</span>{' '}
                {REGISTRY_HOST}/example-package:<span className={c.ph}>{'<TAG-or-DIGEST>'}</span>{'\n'}
                docker push {REGISTRY_HOST}/example-package:<span className={c.ph}>{'<TAG-or-DIGEST>'}</span>
              </code>
            </pre>
            <button
              type="button"
              className={c.codeBlockCopy}
              onClick={handleCopyInstructions}
              aria-label="Copy instructions"
              title="Copy instructions"
            >
              <ClipboardIcon />
            </button>
          </div>
        </div>
      </div>

      {/* ── Section 2: Configure container images ── */}
      <div className={c.section}>
        <h3 className={c.sectionTitle}>Configure container images</h3>
        <p className={c.sectionDesc}>
          Images pushed to this model will appear below. Select and configure the container
          image of your model to create a model version.
        </p>

        <div className={c.card}>
          <div className={c.cardHeader}>
            <span className={c.cardHeaderTitle}>
              Available container images
              <span className={c.cardHeaderCount}>(0)</span>
            </span>
            <button
              type="button"
              className={c.cardHeaderCta}
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon /> Create model version
            </button>
          </div>

          <div className={c.imagesEmpty}>
            <EmptyImagesIcon />
            <p className={c.imagesEmptyText}>
              If you&apos;ve recently pushed images, they could take a while to appear here.
              List updates every 20 seconds.
            </p>
          </div>
        </div>
      </div>

      {createOpen && (
        <CreateModelVersionModal onClose={() => setCreateOpen(false)} />
      )}

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function PlusIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function ClipboardIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="8" height="11" rx="1" />
      <path d="M6 3V2.5a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5V3" />
    </svg>
  );
}

function EmptyImagesIcon() {
  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={c.imagesEmptyIcon}
      aria-hidden="true"
    >
      <rect x="14" y="20" width="36" height="10" rx="1.5" />
      <rect x="14" y="34" width="36" height="10" rx="1.5" />
    </svg>
  );
}
