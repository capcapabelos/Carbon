// lib/ml/storage/index.ts — barrel export

export { ML_BUCKETS, ensureBucket, ensureAllMLBuckets } from './buckets';
export type { MLBucketName } from './buckets';

export {
  snapshotPrefix,
  snapshotSingleFilePath,
  snapshotPartitionPath,
  snapshotManifestPath,
  artifactPrefix,
  artifactPath,
  modelVersionPrefix,
  modelArtifactPath,
} from './paths';

export { signedDownloadUrl, signedDownloadUrls } from './sign';
export type { SignedDownloadOptions } from './sign';

// Signed upload URLs are used by the hosted-training path (materialize +
// train write intermediate parquet artifacts to ml-artifacts). The
// artifact-paradigm flow that used to mint upload URLs for user .pkl
// drops was removed; the helper stays because training still needs it.
export { signedUploadUrl, signedUploadUrls } from './upload';
export type { SignedUploadUrl } from './upload';

export { copyArtifact } from './copy';
export type { CopyArtifactFn, CopyArtifactInput } from './copy';
