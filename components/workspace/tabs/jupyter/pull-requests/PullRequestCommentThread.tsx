// components/workspace/tabs/jupyter/pull-requests/PullRequestCommentThread.tsx
//
// Flat comment list (oldest-first) + composer at the bottom.
// Wired to:
//   GET  /api/notebooks/:id/pull-requests/:prNumber/comments?limit=50
//   POST /api/notebooks/:id/pull-requests/:prNumber/comments
//
// Comments are allowed on any PR state — including merged / closed.
// Max body length: 8000 chars (mirrors SQL CHECK and API validation).

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import styles from './pull-requests.module.css';
import type {
  CreatePullRequestCommentRequest,
  CreatePullRequestCommentResponse,
  ListPullRequestCommentsResponse,
  PullRequestCommentDTO,
} from '@/lib/branches/types';

const MAX_BODY_CHARS = 8000;

interface Props {
  notebookId: string;
  prNumber: number;
}

export default function PullRequestCommentThread({ notebookId, prNumber }: Props) {
  const [comments, setComments] = useState<PullRequestCommentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement>(null);

  // ── Fetch comments ─────────────────────────────────────────────
  const fetchComments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/comments?limit=50`,
        { cache: 'no-store' },
      );
      const json = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((json as { message?: string })?.message || `HTTP ${res.status}`);

      const typed = json as ListPullRequestCommentsResponse;
      setComments(Array.isArray(typed?.comments) ? typed.comments : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load comments');
    } finally {
      setLoading(false);
    }
  }, [notebookId, prNumber]);

  useEffect(() => { fetchComments(); }, [fetchComments]);

  // Scroll to bottom when new comments load
  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [comments.length]);

  // ── Submit comment ─────────────────────────────────────────────
  const handleSubmit = async () => {
    const trimmed = body.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      const reqBody: CreatePullRequestCommentRequest = { body: trimmed };
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
        },
      );
      const json = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((json as { message?: string })?.message || `HTTP ${res.status}`);

      const typed = json as CreatePullRequestCommentResponse;
      setComments((prev) => [...prev, typed.comment]);
      setBody('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to post comment');
    } finally {
      setSubmitting(false);
    }
  };

  // Allow Ctrl+Enter to submit
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const charsLeft = MAX_BODY_CHARS - body.length;
  const nearLimit = charsLeft < 200;
  const canSubmit = body.trim().length > 0 && body.length <= MAX_BODY_CHARS && !submitting;

  return (
    <div className={styles.commentSection}>
      {/* Comment list */}
      <div className={styles.commentList}>
        {loading ? (
          <div className={styles.commentEmpty}>Loading comments…</div>
        ) : error ? (
          <div className={styles.errorRow} style={{ margin: 12 }}>
            {error}{' '}
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ padding: '2px 8px', fontSize: 12, marginLeft: 8 }}
              onClick={fetchComments}
            >
              Retry
            </button>
          </div>
        ) : comments.length === 0 ? (
          <div className={styles.commentEmpty}>
            No comments yet. Be the first to leave a review.
          </div>
        ) : (
          comments.map((c) => <CommentItem key={c.id} comment={c} />)
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <div className={styles.commentComposer}>
        {submitError && (
          <div className={styles.errorRow} style={{ marginBottom: 8 }}>{submitError}</div>
        )}
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Leave a comment… (Ctrl+Enter to submit)"
          maxLength={MAX_BODY_CHARS}
          className={styles.commentTextarea}
        />
        <div className={styles.commentComposerActions}>
          <span className={`${styles.charCount} ${nearLimit ? styles.charCountWarn : ''}`}>
            {charsLeft.toLocaleString()} chars remaining
          </span>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={styles.submitCommentBtn}
          >
            {submitting ? 'Posting…' : 'Comment'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// CommentItem
// ─────────────────────────────────────────────────────────────────

function CommentItem({ comment }: { comment: PullRequestCommentDTO }) {
  // Display name: strip the Clerk user_ prefix if present
  const displayAuthor = comment.author
    ? comment.author.startsWith('user_')
      ? comment.author.slice(5, 13) + '…' // abbreviated clerk ID
      : comment.author
    : 'Unknown';

  return (
    <div className={styles.commentItem}>
      <div className={styles.commentMeta}>
        <span className={styles.commentAuthor}>{displayAuthor}</span>
        <span className={styles.commentDate}>
          {new Date(comment.createdAt).toLocaleString()}
        </span>
      </div>
      <div className={styles.commentBody}>{comment.body}</div>
    </div>
  );
}
