export type AssistantState =
  | 'DISCONNECTED'
  | 'DEVICE_DETECTED'
  | 'DEVICE_AUTHORIZED'
  | 'SHOPEE_OPENED_BY_USER'
  | 'SESSION_VALIDATED'
  | 'ARMED'
  | 'ACTION_DISPATCHED'
  | 'WAITING_FOR_USER_REVIEW'
  | 'USER_CONFIRMED_RESULT'
  | 'FAILED_OR_CANCELLED';

export type DeviceConnectionState =
  | 'authorized'
  | 'unauthorized'
  | 'offline'
  | 'disconnected';

export type TransportMode = 'simulator' | 'webusb';

export interface AdbDevice {
  serial: string;
  model: string;
  product: string;
  androidVersion: string;
  usbPort: string;
  state: DeviceConnectionState;
  transport: TransportMode;
  shopeeForeground: boolean;
  screenResolution: string;
  adbVersion: string;
}

export interface SaleSession {
  session_id: string;
  session_name: string;
  product_note: string;
  shopee_url: string;
  device_serial: string | null;
  expected_app: 'Shopee';
  planned_sale_time: string; // HH:mm:ss local time
  armed: boolean;
  requires_user_confirmation: true;
  validated_at: string | null;
}

export interface ReadinessChecklist {
  usbDebuggingEnabled: boolean;
  deviceAuthorizedOnPhone: boolean;
  shopeeSignedInManually: boolean;
  productPageOpenVerified: boolean;
  screenLayoutChecked: boolean;
  complianceAcknowledged: boolean;
}

export type AllowlistedIpcAction =
  | 'check_device'
  | 'get_device_info'
  | 'validate_session'
  | 'open_shopee_url'
  | 'dispatch_user_approved_action';

export interface IpcRequest {
  protocol_version: number;
  request_id: string;
  session_id: string;
  action: string;
  device_serial: string;
  shopee_url?: string;
  user_triggered?: boolean;
  timestamp_monotonic_ms?: number;
}

export type IpcResponseStatus =
  | 'accepted'
  | 'dispatched'
  | 'rejected'
  | 'device_error'
  | 'service_unavailable'
  | 'timeout';

export interface IpcResponse {
  protocol_version: number;
  request_id: string;
  status: IpcResponseStatus;
  elapsed_ms: number;
  device_connected: boolean;
  purchase_confirmed: false; // PRD 7.4: Never inferred from ADB command success
  message: string;
  code?: string;
}

export interface TimingMetrics {
  triggerToHandlerMs: number;
  rustPrepMs: number;
  ipcRoundTripMs: number;
  adbDispatchMs: number;
  totalLocalDispatchMs: number;
  measuredAtIso: string;
  monotonicMs: number;
}

export type PhoneScreenScenario =
  | 'product_ready'
  | 'checkout_review'
  | 'captcha_challenge'
  | 'virtual_queue'
  | 'unexpected_screen'
  | 'shopee_closed';

export type AuditSeverity = 'info' | 'success' | 'warning' | 'error';

export type AuditCategory =
  | 'device'
  | 'session'
  | 'ipc'
  | 'dispatch'
  | 'safety'
  | 'benchmark'
  | 'user_outcome';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  monotonic_ms: number;
  severity: AuditSeverity;
  category: AuditCategory;
  event: string;
  message: string;
  device_serial_masked?: string;
  request_id?: string;
  elapsed_ms?: number;
  redacted: boolean;
  payload?: Record<string, unknown>;
}

export interface BenchmarkBucket {
  label: string;
  minMs: number;
  maxMs: number;
  count: number;
}

export interface BenchmarkResult {
  totalRequests: number;
  actionType: 'check_device' | 'validate_session';
  ordersPlaced: 0; // PRD Section 12: Never place real orders during benchmark
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  minMs: number;
  meanMs: number;
  errorCount: number;
  errorRatePercent: number;
  durationMs: number;
  buckets: BenchmarkBucket[];
  completedAt: string;
}

export interface RustServiceConfig {
  running: boolean;
  simulateTimeout: boolean;
  transport: 'windows_named_pipe' | 'localhost_tcp';
  endpoint: string;
  protocolVersion: number;
  pid: number;
  uptimeSeconds: number;
}

export type NavSection =
  | 'console'
  | 'rust-ipc'
  | 'benchmark'
  | 'audit-log'
  | 'desktop-kit';

export type Locale = 'id' | 'en';
