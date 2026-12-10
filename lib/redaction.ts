import type { AuditLogEntry } from './types';

export interface RedactionResult {
  sanitized: string;
  redacted: boolean;
  matchedRules: string[];
}

const REDACTION_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  {
    name: 'password',
    regex: /\b(password|passwd|pwd|sandi)\s*[:=]\s*([^\s,;]+)/gi,
    replacement: '$1=[REDACTED_SECRET]',
  },
  {
    name: 'otp',
    regex: /\b(otp|pin|verifikasi|verification[_\s-]?code|kode)\s*[:=]\s*(\d{4,8})\b/gi,
    replacement: '$1=[REDACTED_OTP]',
  },
  {
    name: 'bearer_token',
    regex: /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '$1[REDACTED_TOKEN]',
  },
  {
    name: 'token_kv',
    regex: /\b(access_token|refresh_token|session_token|auth_token|token|cookie|set-cookie|spc_ec|spc_st)\s*[:=]\s*([^\s,;]+)/gi,
    replacement: '$1=[REDACTED_CREDENTIAL]',
  },
  {
    name: 'card_number',
    regex: /\b(?:\d[ -]*?){13,19}\b/g,
    replacement: '[REDACTED_PAYMENT_NUMBER]',
  },
  {
    name: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    name: 'phone_id',
    regex: /\b(?:\+62|62|0)8\d{7,11}\b/g,
    replacement: '[REDACTED_PHONE]',
  },
];

export function redactSensitiveText(input: string): RedactionResult {
  let sanitized = input;
  const matchedRules: string[] = [];

  for (const rule of REDACTION_PATTERNS) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(sanitized)) {
      matchedRules.push(rule.name);
      rule.regex.lastIndex = 0;
      sanitized = sanitized.replace(rule.regex, rule.replacement);
    }
  }

  return {
    sanitized,
    redacted: matchedRules.length > 0,
    matchedRules,
  };
}

export function maskDeviceSerial(serial: string | null | undefined): string {
  if (!serial) return 'NONE';
  const trimmed = serial.trim();
  if (trimmed.length <= 4) return '****';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-3)}`;
}

export function redactPayload(
  payload?: Record<string, unknown>
): { sanitized?: Record<string, unknown>; redacted: boolean } {
  if (!payload) return { sanitized: undefined, redacted: false };

  let anyRedacted = false;
  const result: Record<string, unknown> = {};
  const sensitiveKeys = new Set([
    'password',
    'passwd',
    'otp',
    'pin',
    'cookie',
    'cookies',
    'token',
    'access_token',
    'session_token',
    'card_number',
    'cvv',
    'payment_credential',
  ]);

  for (const [key, value] of Object.entries(payload)) {
    const lowerKey = key.toLowerCase();
    if (sensitiveKeys.has(lowerKey)) {
      result[key] = '[REDACTED]';
      anyRedacted = true;
      continue;
    }

    if (lowerKey === 'device_serial' && typeof value === 'string') {
      result[key] = maskDeviceSerial(value);
      anyRedacted = true;
      continue;
    }

    if (typeof value === 'string') {
      const res = redactSensitiveText(value);
      result[key] = res.sanitized;
      if (res.redacted) anyRedacted = true;
    } else {
      result[key] = value;
    }
  }

  return { sanitized: result, redacted: anyRedacted };
}

export function formatAuditLogsAsJsonl(entries: AuditLogEntry[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join('\n');
}
