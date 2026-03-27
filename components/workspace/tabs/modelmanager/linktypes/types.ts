// Shared types for link type components

export interface LinkTypeRecord {
  id: string;
  name: string;
  display_name: string;
  description: string;
  cardinality: string;
  foreign_key_column?: string;
  auto_detected?: boolean;
  status: string;
  source_type_id: string;
  target_type_id: string;
  source_type_name: string;
  target_type_name: string;
  source_type_color: string;
  target_type_color: string;
  source_type_icon?: string;
  target_type_icon?: string;
  link_count: number;
  created_at: string;
  metadata?: Record<string, any>;
}
