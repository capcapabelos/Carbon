// ═══════════════════════════════════════════════════════════════════
// MappingStep.tsx
// Step 2 dispatcher — routes to the right variant based on step 1.
// Supports: object (create/modify/modify_or_create) + connector
// (Delete skips this step entirely — handled by the wizard.)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import wz from '../../modelmanager.module.css';
import s from '../actionwizard.module.css';
import CreateObjectMapping from './CreateObjectMapping';
import ModifyObjectMapping from './ModifyObjectMapping';
import ConnectorMapping from './ConnectorMapping';
import LinkMapping from './LinkMapping';
import type { CreateObjectMappingValue, ModifyObjectMappingValue, LinkMappingValue } from './types';
import type { ConnectorMappingValue } from '../templates/types';
import type { ActionTypeStep1Value } from '../ActionTypeStep';

interface Props {
  step1: ActionTypeStep1Value;
  createObjectValue: CreateObjectMappingValue;
  onChangeCreateObject: (v: CreateObjectMappingValue) => void;
  modifyObjectValue: ModifyObjectMappingValue;
  onChangeModifyObject: (v: ModifyObjectMappingValue) => void;
  connectorValue: ConnectorMappingValue;
  onChangeConnector: (v: ConnectorMappingValue) => void;
  linkValue: LinkMappingValue;
  onChangeLink: (v: LinkMappingValue) => void;
}

export default function MappingStep({
  step1,
  createObjectValue, onChangeCreateObject,
  modifyObjectValue, onChangeModifyObject,
  connectorValue, onChangeConnector,
  linkValue, onChangeLink,
}: Props) {
  const isCreateObject = step1.kind === 'object' && step1.objectOperation === 'create';
  const isModifyObject = step1.kind === 'object' && step1.objectOperation === 'modify';
  const isModifyOrCreate = step1.kind === 'object' && step1.objectOperation === 'modify_or_create';
  const isLink = step1.kind === 'link' && !!step1.linkOperation;
  const isConnector = step1.kind === 'connector' && !!step1.connectorSelection;

  const connectorSel = step1.connectorSelection;

  // Fase 9 — connector variant fills the available height so the
  // mapping canvas can breathe.  Other variants keep the original
  // block-flow layout.
  if (isConnector && connectorSel) {
    return (
      <div style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}>
        <div className={wz.wizStepLabel}>STEP 2</div>
        <h2 className={wz.wizStepTitle}>Map connector fields</h2>
        <p className={wz.wizStepDesc}>
          Connect {connectorSel.app.displayName} fields to your ontology properties
        </p>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ConnectorMapping
            connectorSelection={connectorSel}
            value={connectorValue}
            onChange={onChangeConnector}
          />
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className={wz.wizStepLabel}>STEP 2</div>
      <h2 className={wz.wizStepTitle}>Map action parameters</h2>
      <p className={wz.wizStepDesc}>
        Map the action parameters that will be used as inputs to this action
      </p>

      {isCreateObject ? (
        <CreateObjectMapping value={createObjectValue} onChange={onChangeCreateObject} />
      ) : isModifyObject ? (
        <ModifyObjectMapping value={modifyObjectValue} onChange={onChangeModifyObject} />
      ) : isModifyOrCreate ? (
        <ModifyObjectMapping value={modifyObjectValue} onChange={onChangeModifyObject} upsertHeader />
      ) : isLink ? (
        <LinkMapping
          linkOperation={step1.linkOperation!}
          value={linkValue}
          onChange={onChangeLink}
        />
      ) : (
        <div className={s.otEmpty} style={{ padding: '40px 0' }}>
          Mapping for this action variant isn&apos;t available yet.
        </div>
      )}
    </div>
  );
}
