// lib/triggers/types.ts
// ============================================================================
// Trigger Framework Types — the contract every trigger adapter must follow
// ============================================================================

/**
 * How a trigger receives events from the external service
 */
export type TriggerMode = 'webhook' | 'polling';

/**
 * Result of registering a webhook with an external service
 */
export interface WebhookRegistrationResult {
  success: boolean;
  /** The webhook ID returned by the external service (for deregistration) */
  externalWebhookId?: string;
  /** The URL that was registered */
  registeredUrl?: string;
  /** Error message if registration failed */
  error?: string;
  /** Extra metadata (secret, verification token, etc.) */
  meta?: Record<string, any>;
}

/**
 * Every trigger adapter must implement this interface.
 *
 * Webhook adapters: register/unregister a webhook URL with the external service.
 * Polling adapters: define what to poll and how often.
 */
export interface TriggerAdapter {
  /** Human-readable name */
  name: string;

  /** How this trigger works */
  mode: TriggerMode;

  /** Service type for credential lookup (e.g. 'slack', 'github') */
  serviceType: string;

  /**
   * WEBHOOK MODE: Register our webhook URL with the external service.
   * Uses the user's credentials to call the service's API.
   */
  registerWebhook?(params: {
    /** Our webhook URL the service should send events to */
    webhookUrl: string;
    /** User's credentials for this service */
    credentials: Record<string, any>;
    /** Node parameters (may contain event types, channels, etc.) */
    nodeParams: Record<string, any>;
  }): Promise<WebhookRegistrationResult>;

  /**
   * WEBHOOK MODE: Remove our webhook from the external service.
   */
  unregisterWebhook?(params: {
    /** The webhook ID from registration */
    externalWebhookId: string;
    /** User's credentials */
    credentials: Record<string, any>;
    /** Extra metadata from registration */
    meta?: Record<string, any>;
  }): Promise<{ success: boolean; error?: string }>;

  /**
   * POLLING MODE: Default polling interval in milliseconds
   */
  pollingInterval?: number;

  /**
   * POLLING MODE: Fetch new items since last check.
   * Returns the new items (if any) to trigger the workflow.
   */
  poll?(params: {
    credentials: Record<string, any>;
    nodeParams: Record<string, any>;
    /** Cursor/timestamp from last poll (undefined on first poll) */
    lastPollState?: any;
  }): Promise<{
    items: any[];
    /** State to pass to next poll (timestamp, cursor, etc.) */
    pollState: any;
  }>;
}

/**
 * Stored in workflow.meta when a trigger is activated
 */
export interface ActivatedTriggerMeta {
  triggerType: TriggerMode;
  serviceType: string;
  adapterName: string;
  /** For webhooks: the external ID returned by the service */
  externalWebhookId?: string;
  /** Our internal webhook path */
  webhookPath?: string;
  /** For polling: the BullMQ job key */
  pollingJobKey?: string;
  /** Extra metadata (secrets, tokens, etc.) */
  meta?: Record<string, any>;
  activatedAt: string;
}
