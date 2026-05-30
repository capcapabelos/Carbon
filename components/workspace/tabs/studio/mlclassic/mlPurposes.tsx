import React from 'react';

export type MLPurpose = 'forecast' | 'regression' | 'classification';

export interface PurposeDef {
  id: MLPurpose;
  title: string;
  description: string;
  color: string;
  bgColor: string;
  icon: React.ReactNode;
}

export const PURPOSES: PurposeDef[] = [
  {
    id: 'forecast',
    title: 'Time series forecasting',
    description: 'Predicting future values by analyzing patterns in data collected over time, where the order and timing of data points are important.',
    color: 'var(--ws-accent-primary)',
    bgColor: 'var(--ws-accent-primary-softer)',
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 15l4-5 3 2 4-6 3 4" />
        <path d="M3 17.5h14" />
      </svg>
    ),
  },
  {
    id: 'regression',
    title: 'Regression',
    description: 'Predicting a value based on the relationship between that value and one or more input variables, without considering the order of the data.',
    color: 'var(--ws-accent-info)',
    bgColor: 'var(--ws-accent-info-soft)',
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 16L17 5" />
        <circle cx="6" cy="13.5" r="1.3" fill="currentColor" stroke="none" />
        <circle cx="10" cy="10.5" r="1.3" fill="currentColor" stroke="none" />
        <circle cx="14" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
        <path d="M3 17.5h14" />
      </svg>
    ),
  },
  {
    id: 'classification',
    title: 'Classification',
    description: 'Predicting the category an input belongs to from two or more possible categories.',
    color: 'var(--ws-accent-warning)',
    bgColor: 'var(--ws-accent-warning-soft)',
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="4.5" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="4" cy="15" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="10" cy="15" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="16" cy="15" r="1.8" fill="currentColor" stroke="none" />
        <path d="M10 6.3v2.4M10 8.7L4.6 13.3M10 8.7v4.5M10 8.7l5.4 4.6" />
      </svg>
    ),
  },
];

export function getPurpose(id: MLPurpose): PurposeDef {
  return PURPOSES.find(p => p.id === id) || PURPOSES[0];
}
