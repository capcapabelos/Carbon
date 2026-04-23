'use client';

import React from 'react';
import styles from '../dashboards.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import WidgetConfigPanel from './WidgetConfigPanel';
import type { DashboardDataset } from './types';
import type { DashboardWidget } from './types';

interface Props {
  selectedWidget: DashboardWidget | null;
  datasets: DashboardDataset[];
  layoutCols: number;
  onUpdateWidget: (updates: Partial<DashboardWidget>) => void;
  onClose: () => void;
}

export default function WidgetConfigSidebar({
  selectedWidget,
  datasets,
  layoutCols,
  onUpdateWidget,
  onClose,
}: Props) {
  if (selectedWidget) {
    return (
      <WidgetConfigPanel
        widget={selectedWidget}
        datasets={datasets}
        layoutCols={layoutCols}
        onUpdateWidget={onUpdateWidget}
        onClose={onClose}
      />
    );
  }

  return (
    <div className={styles.configPanelHint}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <div className={styles.configPanelHintIconOutlined}>
          {renderIconByName('select', 48, '#8b8b96')}
        </div>
        <span style={{ fontSize: 12, color: 'var(--ws-text-quaternary)' }}>Select a widget to configure</span>
      </div>
    </div>
  );
}
