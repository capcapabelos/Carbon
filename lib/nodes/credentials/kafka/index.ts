// lib/nodes/credentials/kafka/index.ts

export { Kafka, kafkaCredentials } from './Kafka.credentials';

export const allKafkaCredentials = [
  'kafka',
] as const;

export type KafkaCredentialType = typeof allKafkaCredentials[number];

export const kafkaAuthValueMap = {
  kafka: 'kafka',
} as const;
