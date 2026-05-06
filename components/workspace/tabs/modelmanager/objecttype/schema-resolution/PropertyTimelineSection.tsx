// components/workspace/tabs/modelmanager/objecttype/schema-resolution/PropertyTimelineSection.tsx
//
// Phase C — collapsible "Activity" section mounted at the bottom of
// PropertySidebar. Always available (deprecated or not), so users
// can audit a healthy property's lineage too. Collapsed by default
// to keep the sidebar tight; expands lazy-loaded.
//
// Wires:
//   · useBindingHistory  → fetch the timeline payload
//   · BindingTimeline    → render the ribbon
//   · CompareWithSource  → drill-down modal for schema_version rows

'use client';

import React, { useState, useImperativeHandle, forwardRef, useRef } from 'react';
import BindingTimeline from './BindingTimeline';
import CompareWithSource from './CompareWithSource';
import { useBindingHistory } from './useBindingHistory';

export interface PropertyTimelineSectionHandle {
  expand: () => void;
  reload: () => void;
}

interface Props {
  propertyId: string;
  /** Start expanded. When the parent UX dictates that a freshly
   *  deprecated property should reveal its activity right away. */
  defaultOpen?: boolean;
}

const PropertyTimelineSection = forwardRef<
  PropertyTimelineSectionHandle,
  Props
>(function PropertyTimelineSection({ propertyId, defaultOpen = false }, ref) {
  const [open, setOpen] = useState(defaultOpen);
  const [compareTarget, setCompareTarget] = useState<{
    versionId: string;
    datasetId: string;
  } | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);

  const { data, loading, error, reload } = useBindingHistory(
    open ? propertyId : null,
  );

  useImperativeHandle(
    ref,
    () => ({
      expand: () => {
        setOpen(true);
        // Defer the scroll to the next frame so the expanded body
        // is in the DOM before we measure. The sidebar body is the
        // scrollable parent; scrollIntoView with {block: 'nearest'}
        // brings the section into view without scrolling the rest
        // of the page.
        requestAnimationFrame(() => {
          sectionRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        });
      },
      reload,
    }),
    [reload],
  );

  return (
    <>
      <div
        ref={sectionRef}
        style={{
          margin: '14px 0 0',
          borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          paddingTop: 10,
        }}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 4px',
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--ws-text-secondary, #57606a)"
            strokeWidth="2.4"
            strokeLinecap="round"
            style={{
              transition: 'transform 0.15s',
              transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
              flexShrink: 0,
            }}
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: 'var(--ws-text-secondary, #57606a)',
              flex: 1,
              textAlign: 'left',
            }}
          >
            Activity
          </span>
          <span
            style={{
              fontSize: 10.5,
              color: 'var(--ws-text-tertiary, #8b949e)',
              fontWeight: 500,
            }}
          >
            {open && data
              ? `${data.events.length} event${data.events.length === 1 ? '' : 's'}`
              : 'Click to load'}
          </span>
        </button>

        {open && (
          <div style={{ marginTop: 4 }}>
            {loading && !data && (
              <div
                style={{
                  padding: '14px 8px',
                  fontSize: 12,
                  color: 'var(--ws-text-tertiary, #8b949e)',
                  textAlign: 'center',
                }}
              >
                Loading history…
              </div>
            )}
            {error && !data && (
              <div
                style={{
                  padding: '10px 12px',
                  fontSize: 12,
                  color: '#cf222e',
                  background: 'rgba(207,34,46,0.05)',
                  border: '1px solid rgba(207,34,46,0.18)',
                  borderRadius: 6,
                }}
              >
                Failed to load activity: {error}
              </div>
            )}
            {data && (
              <BindingTimeline
                history={data}
                dense
                onCompare={(versionId, datasetId) =>
                  setCompareTarget({ versionId, datasetId })
                }
                emptyHint={
                  <>
                    No recorded events yet for this property. Schema changes,
                    deprecations, and re-binds will appear here.
                  </>
                }
              />
            )}
          </div>
        )}
      </div>

      {compareTarget && data && (
        <CompareWithSource
          property={data.property}
          datasetId={compareTarget.datasetId}
          versionId={compareTarget.versionId}
          onClose={() => setCompareTarget(null)}
        />
      )}
    </>
  );
});

export default PropertyTimelineSection;
