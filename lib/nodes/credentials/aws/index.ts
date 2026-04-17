// lib/nodes/credentials/aws/index.ts

export { Aws, awsCredentials } from './Aws.credentials';
export { AwsAssumeRole, awsAssumeRoleCredentials } from './AwsAssumeRole.credentials';

export const awsAllCredentials = [
  { name: 'aws', displayName: 'AWS IAM' },
  { name: 'awsAssumeRole', displayName: 'AWS Assume Role' },
];

export const awsAuthValueMap: Record<string, string> = {
  iam: 'aws',
  assumeRole: 'awsAssumeRole',
};

export type AwsCredentialType = 'aws' | 'awsAssumeRole';
