// lib/pipelines/mediaSetSchema.ts
// The fixed schema a media_set artifact produces — 4 columns mirroring a
// Foundry media set view. Single source of truth shared across:
//   · the canvas upstream-schema seed (so a transform/split/join chained off
//     a media set reads these columns at design-time),
//   · the media-set-output endpoint (the schema-only datasets row a DB-backed
//     downstream artifact points its source_dataset_id at),
//   · the Selection-preview columns.

export interface MediaSetSchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export const MEDIA_SET_SCHEMA: MediaSetSchemaColumn[] = [
  { name: 'media_reference', type: 'string', nullable: false },
  { name: 'media_item_rid', type: 'string', nullable: false },
  { name: 'timestamp', type: 'timestamp', nullable: false },
  { name: 'path', type: 'string', nullable: false },
];
