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
  uploadStagingPrefix,
  uploadStagingPath,
  modelVersionPrefix,
  modelArtifactPath,
  modelInputExamplePath,
  INPUT_EXAMPLE_FILENAME,
} from './paths';

export { signedDownloadUrl, signedDownloadUrls } from './sign';
export type { SignedDownloadOptions } from './sign';

export { signedUploadUrl, signedUploadUrls } from './upload';
export type { SignedUploadUrl } from './upload';

export { copyArtifact } from './copy';
export type { CopyArtifactFn, CopyArtifactInput } from './copy';
