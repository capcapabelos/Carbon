// lib/ml/registry/index.ts
//
// Barrel export for the model registry service layer. The API routes
// (PR5.5) and the smoke script (PR5.7) import from here.

export * from './types';
export * from './errors';
export * from './models';
export * from './versions';
export * from './transitions';
export * from './aliases';
export * from './signature';
export * from './register-from-run';
export * from './rbac';
export * from './api-error';
export * from './predict-helpers';
export * from './upload-client';
export * from './tags';
