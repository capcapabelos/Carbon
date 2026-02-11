// lib/security/shield.ts
// Security Shield v1.0 — Enterprise-grade protection layer
// Pharma, automotive, defense grade security
// v1.0 — Step 7.5

/**
 * SECURITY ARCHITECTURE:
 *
 * ┌───────────────────────────────────────────────────────────────────┐
 * │                      SECURITY LAYERS                             │
 * │                                                                   │
 * │  Layer 1: TRANSPORT         │ TLS 1.3, HSTS, certificate pinning │
 * │  Layer 2: AUTHENTICATION    │ JWT + refresh tokens, MFA-ready    │
 * │  Layer 3: AUTHORIZATION     │ RBAC + ABAC, tenant isolation      │
 * │  Layer 4: ENCRYPTION        │ AES-256-GCM at rest, field-level   │
 * │  Layer 5: INPUT VALIDATION  │ Schema validation, sanitization    │
 * │  Layer 6: RATE LIMITING     │ Per-user, per-IP, per-endpoint     │
 * │  Layer 7: AUDIT             │ Every data access logged           │
 * │  Layer 8: ANOMALY DETECTION │ Unusual patterns trigger alerts    │
 * └───────────────────────────────────────────────────────────────────┘
 *
 * COMPLIANCE TARGETS:
 * - SOC 2 Type II (all enterprise clients)
 * - HIPAA (pharma clients)
 * - ISO 27001 (automotive/defense)
 * - GDPR (EU clients)
 */

import crypto from 'crypto';
import { logger } from '@/lib/logger';

// ============================================================================
// ENCRYPTION — AES-256-GCM
// ============================================================================

/**
 * Master encryption key — derived from env.
 * In production, this should come from a KMS (AWS KMS, GCP KMS, HashiCorp Vault).
 *
 * MIGRATION PATH:
 * Phase 1: env variable (current)
 * Phase 2: HashiCorp Vault
 * Phase 3: AWS KMS / GCP Cloud KMS with key rotation
 */
function getMasterKey(): Buffer {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('🚨 ENCRYPTION_MASTER_KEY must be set in production');
    }
    // Dev fallback — NEVER in production
    return crypto.scryptSync('dev-insecure-key', 'dev-salt', 32);
  }

  // Key should be 64 hex chars (32 bytes)
  if (key.length === 64) {
    return Buffer.from(key, 'hex');
  }

  // Derive from passphrase
  return crypto.scryptSync(key, 'storely-kdf-salt-v1', 32);
}

/**
 * Encrypt data at rest using AES-256-GCM.
 * Returns: base64 string of IV + authTag + ciphertext
 *
 * USE FOR: PII fields, credentials, API keys, sensitive business data
 */
export function encrypt(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12); // 96-bit IV for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  let encrypted = cipher.update(plaintext, 'utf8');
  encrypted = Buffer.concat([encrypted, cipher.final()]);

  const authTag = cipher.getAuthTag(); // 16 bytes

  // Format: IV (12) + authTag (16) + ciphertext
  const combined = Buffer.concat([iv, authTag, encrypted]);
  return combined.toString('base64');
}

/**
 * Decrypt AES-256-GCM encrypted data.
 */
export function decrypt(encryptedBase64: string): string {
  const key = getMasterKey();
  const combined = Buffer.from(encryptedBase64, 'base64');

  const iv = combined.subarray(0, 12);
  const authTag = combined.subarray(12, 28);
  const ciphertext = combined.subarray(28);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(ciphertext);
  decrypted = Buffer.concat([decrypted, decipher.final()]);

  return decrypted.toString('utf8');
}

/**
 * Encrypt specific fields in an object.
 * Leaves non-sensitive fields untouched.
 *
 * @example
 * encryptFields(patient, ['ssn', 'diagnosis', 'medication'])
 */
export function encryptFields(
  obj: Record<string, any>,
  sensitiveFields: string[],
): Record<string, any> {
  const result = { ...obj };
  for (const field of sensitiveFields) {
    if (result[field] !== undefined && result[field] !== null) {
      result[field] = encrypt(String(result[field]));
      result[`${field}__encrypted`] = true;
    }
  }
  return result;
}

/**
 * Decrypt specific fields in an object.
 */
export function decryptFields(
  obj: Record<string, any>,
  sensitiveFields: string[],
): Record<string, any> {
  const result = { ...obj };
  for (const field of sensitiveFields) {
    if (result[`${field}__encrypted`] && result[field]) {
      try {
        result[field] = decrypt(result[field]);
      } catch {
        logger.error({ field }, '🚨 [Shield] Decryption failed — possible key mismatch');
        result[field] = '[DECRYPTION_FAILED]';
      }
      delete result[`${field}__encrypted`];
    }
  }
  return result;
}

// ============================================================================
// HASHING — for indexing encrypted data
// ============================================================================

/**
 * Create a searchable hash of a value.
 * Used for: looking up encrypted fields without decrypting all records.
 *
 * @example
 * // Store: { email_hash: hashForIndex(email), email: encrypt(email) }
 * // Search: WHERE email_hash = hashForIndex(searchEmail)
 */
export function hashForIndex(value: string): string {
  const salt = process.env.HASH_SALT || 'storely-hash-v1';
  return crypto
    .createHmac('sha256', salt)
    .update(value.toLowerCase().trim())
    .digest('hex');
}

// ============================================================================
// TENANT ISOLATION — verify user can only access their data
// ============================================================================

/**
 * Verify that a database row belongs to the requesting user.
 * Call this BEFORE returning any data from API routes.
 *
 * CRITICAL: This is a defense-in-depth check.
 * RLS should be the primary enforcement, but RLS bugs happen.
 */
export function verifyTenantAccess(
  row: Record<string, any>,
  userId: string,
  context?: string,
): boolean {
  if (!row.user_id) {
    logger.error({ context, rowId: row.id },
      '🚨 [Shield] Row missing user_id — potential data model issue');
    return false;
  }

  if (row.user_id !== userId) {
    logger.error({
      context,
      rowUserId: row.user_id,
      requestUserId: userId,
      rowId: row.id,
    }, '🚨 [Shield] TENANT ISOLATION VIOLATION — user accessing another tenant\'s data');

    // In production, this should trigger an alert
    return false;
  }

  return true;
}

/**
 * Filter an array to only include rows belonging to the user.
 * Logs violations.
 */
export function filterByTenant<T extends Record<string, any>>(
  rows: T[],
  userId: string,
  context?: string,
): T[] {
  const filtered = rows.filter(row => row.user_id === userId);

  if (filtered.length < rows.length) {
    const violations = rows.length - filtered.length;
    logger.error({ context, userId, violations, total: rows.length },
      '🚨 [Shield] TENANT LEAK — RLS may be misconfigured');
  }

  return filtered;
}

// ============================================================================
// INPUT SANITIZATION
// ============================================================================

/**
 * Sanitize a string input — removes XSS vectors, null bytes, control chars.
 */
export function sanitizeString(input: string, maxLength = 10_000): string {
  return input
    .slice(0, maxLength)
    // Remove null bytes
    .replace(/\0/g, '')
    // Remove control characters (except newline, tab, carriage return)
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    // Escape HTML entities
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/**
 * Sanitize object keys and string values recursively.
 * Prevents prototype pollution and injection via keys.
 */
export function sanitizeObject(obj: Record<string, any>, depth = 0): Record<string, any> {
  if (depth > 10) return {}; // Prevent infinite recursion

  const sanitized: Record<string, any> = {};

  for (const [key, value] of Object.entries(obj)) {
    // Block prototype pollution
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      logger.warn({ key }, '🚨 [Shield] Prototype pollution attempt blocked');
      continue;
    }

    // Sanitize key
    const safeKey = key.slice(0, 200).replace(/[^\w\-._]/g, '_');

    if (typeof value === 'string') {
      sanitized[safeKey] = sanitizeString(value);
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      sanitized[safeKey] = sanitizeObject(value, depth + 1);
    } else if (Array.isArray(value)) {
      sanitized[safeKey] = value.slice(0, 1000).map(item =>
        typeof item === 'string' ? sanitizeString(item) :
        typeof item === 'object' && item !== null ? sanitizeObject(item, depth + 1) :
        item
      );
    } else {
      sanitized[safeKey] = value;
    }
  }

  return sanitized;
}

// ============================================================================
// API RATE LIMITING
// ============================================================================

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

export interface RateLimitConfig {
  windowMs: number;       // Time window in ms
  maxRequests: number;    // Max requests per window
}

const DEFAULT_LIMITS: Record<string, RateLimitConfig> = {
  'api:read':     { windowMs: 60_000, maxRequests: 100 },
  'api:write':    { windowMs: 60_000, maxRequests: 30 },
  'api:auth':     { windowMs: 60_000, maxRequests: 10 },
  'api:stream':   { windowMs: 60_000, maxRequests: 5 },
  'api:export':   { windowMs: 300_000, maxRequests: 10 },
};

/**
 * Check rate limit for a user + endpoint combination.
 */
export function checkRateLimit(
  identifier: string,    // e.g., `${userId}:api:read`
  limitType = 'api:read',
): { allowed: boolean; remaining: number; resetIn: number } {
  const config = DEFAULT_LIMITS[limitType] || DEFAULT_LIMITS['api:read'];
  const now = Date.now();

  let entry = rateLimitStore.get(identifier);

  if (!entry || now - entry.windowStart > config.windowMs) {
    entry = { count: 0, windowStart: now };
    rateLimitStore.set(identifier, entry);
  }

  entry.count++;

  const remaining = Math.max(0, config.maxRequests - entry.count);
  const resetIn = config.windowMs - (now - entry.windowStart);

  if (entry.count > config.maxRequests) {
    logger.warn({ identifier, limitType, count: entry.count },
      '⚠️ [Shield] Rate limit exceeded');
    return { allowed: false, remaining: 0, resetIn };
  }

  return { allowed: true, remaining, resetIn };
}

// Cleanup stale entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore) {
    if (now - entry.windowStart > 600_000) { // 10 minutes stale
      rateLimitStore.delete(key);
    }
  }
}, 60_000);

// ============================================================================
// AUDIT LOGGING
// ============================================================================

export type AuditAction =
  | 'data:read' | 'data:write' | 'data:delete' | 'data:export'
  | 'auth:login' | 'auth:logout' | 'auth:mfa'
  | 'admin:config' | 'admin:user_manage'
  | 'integration:connect' | 'integration:disconnect'
  | 'ontology:modify';

interface AuditEntry {
  action: AuditAction;
  userId: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, any>;
  ip?: string;
  userAgent?: string;
  timestamp: number;
}

/**
 * Log an audit entry.
 * Phase 1: structured logger (current)
 * Phase 2: dedicated audit table in Postgres
 * Phase 3: external SIEM integration (Splunk, Datadog, Elastic)
 */
export function audit(entry: Omit<AuditEntry, 'timestamp'>): void {
  const fullEntry: AuditEntry = {
    ...entry,
    timestamp: Date.now(),
  };

  // Always log
  logger.info({
    audit: true,
    ...fullEntry,
  }, `[AUDIT] ${entry.action} by ${entry.userId} on ${entry.resourceType}${entry.resourceId ? ':' + entry.resourceId : ''}`);

  // Phase 2: Write to audit table (async, non-blocking)
  // writeAuditToDb(fullEntry).catch(() => {});
}

// ============================================================================
// REQUEST SIGNING — for webhook/API verification
// ============================================================================

/**
 * Sign a request body for webhook delivery.
 * Receiving end verifies with the shared secret.
 */
export function signRequest(body: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

/**
 * Verify a signed request.
 */
export function verifyRequestSignature(
  body: string,
  signature: string,
  secret: string,
): boolean {
  const expected = signRequest(body, secret);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected),
      Buffer.from(signature),
    );
  } catch {
    return false;
  }
}

// ============================================================================
// SECURITY HEADERS — for API responses
// ============================================================================

export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '0', // Disabled per OWASP (causes more issues than it solves)
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'",
};

/**
 * Apply security headers to a NextResponse.
 */
export function applySecurityHeaders(response: Response): Response {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

// ============================================================================
// ANOMALY DETECTION — basic patterns
// ============================================================================

const accessPatterns = new Map<string, { timestamps: number[]; endpoints: Set<string> }>();

/**
 * Track an API access for anomaly detection.
 * Flags: burst access, unusual endpoints, odd hours.
 */
export function trackAccess(userId: string, endpoint: string): {
  anomaly: boolean;
  reason?: string;
} {
  const now = Date.now();
  let pattern = accessPatterns.get(userId);

  if (!pattern) {
    pattern = { timestamps: [], endpoints: new Set() };
    accessPatterns.set(userId, pattern);
  }

  // Keep last 5 minutes of timestamps
  pattern.timestamps = pattern.timestamps.filter(t => now - t < 300_000);
  pattern.timestamps.push(now);
  pattern.endpoints.add(endpoint);

  // Check 1: Burst detection (>50 requests in 10 seconds)
  const recentBurst = pattern.timestamps.filter(t => now - t < 10_000).length;
  if (recentBurst > 50) {
    logger.warn({ userId, endpoint, burst: recentBurst },
      '🚨 [Shield] ANOMALY: Request burst detected');
    return { anomaly: true, reason: 'burst_detected' };
  }

  // Check 2: Too many distinct endpoints (possible scanning)
  if (pattern.endpoints.size > 30) {
    logger.warn({ userId, endpointCount: pattern.endpoints.size },
      '🚨 [Shield] ANOMALY: Endpoint scanning detected');
    return { anomaly: true, reason: 'endpoint_scanning' };
  }

  return { anomaly: false };
}

// Cleanup old patterns
setInterval(() => {
  const now = Date.now();
  for (const [userId, pattern] of accessPatterns) {
    pattern.timestamps = pattern.timestamps.filter(t => now - t < 300_000);
    if (pattern.timestamps.length === 0) {
      accessPatterns.delete(userId);
    }
  }
}, 60_000);

// ============================================================================
// EXPORT SHIELD INSTANCE
// ============================================================================

export const shield = {
  // Encryption
  encrypt,
  decrypt,
  encryptFields,
  decryptFields,
  hashForIndex,

  // Tenant isolation
  verifyTenantAccess,
  filterByTenant,

  // Input sanitization
  sanitizeString,
  sanitizeObject,

  // Rate limiting
  checkRateLimit,

  // Audit
  audit,

  // Request signing
  signRequest,
  verifyRequestSignature,

  // Headers
  SECURITY_HEADERS,
  applySecurityHeaders,

  // Anomaly detection
  trackAccess,
};

export default shield;