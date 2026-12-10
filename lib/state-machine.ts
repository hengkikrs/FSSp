import type {
  AdbDevice,
  AssistantState,
  PhoneScreenScenario,
  ReadinessChecklist,
  SaleSession,
} from './types';

export const STATE_ORDER: AssistantState[] = [
  'DISCONNECTED',
  'DEVICE_DETECTED',
  'DEVICE_AUTHORIZED',
  'SHOPEE_OPENED_BY_USER',
  'SESSION_VALIDATED',
  'ARMED',
  'ACTION_DISPATCHED',
  'WAITING_FOR_USER_REVIEW',
  'USER_CONFIRMED_RESULT',
  'FAILED_OR_CANCELLED',
];

export interface ValidationIssue {
  code: string;
  field: string;
  messageId: string;
  messageEn: string;
}

export interface SessionValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export function isChecklistComplete(checklist: ReadinessChecklist): boolean {
  return (
    checklist.usbDebuggingEnabled &&
    checklist.deviceAuthorizedOnPhone &&
    checklist.shopeeSignedInManually &&
    checklist.productPageOpenVerified &&
    checklist.screenLayoutChecked &&
    checklist.complianceAcknowledged
  );
}

export function countChecklistCompleted(checklist: ReadinessChecklist): number {
  return Object.values(checklist).filter(Boolean).length;
}

export function deriveDevicePhaseState(
  devices: AdbDevice[],
  selectedSerial: string | null
): AssistantState {
  if (devices.length === 0) {
    return 'DISCONNECTED';
  }

  // PRD 7.1: Do not silently select an arbitrary device when multiple devices are connected.
  if (!selectedSerial) {
    return 'DEVICE_DETECTED';
  }

  const selected = devices.find((d) => d.serial === selectedSerial);
  if (!selected || selected.state === 'disconnected' || selected.state === 'offline') {
    return 'DISCONNECTED';
  }

  if (selected.state === 'unauthorized') {
    return 'DEVICE_DETECTED';
  }

  if (!selected.shopeeForeground) {
    return 'DEVICE_AUTHORIZED';
  }

  return 'SHOPEE_OPENED_BY_USER';
}

export function validateSaleSession(params: {
  session: SaleSession;
  devices: AdbDevice[];
  checklist: ReadinessChecklist;
  rustServiceRunning: boolean;
}): SessionValidationResult {
  const { session, devices, checklist, rustServiceRunning } = params;
  const issues: ValidationIssue[] = [];

  if (!session.session_name.trim()) {
    issues.push({
      code: 'MISSING_SESSION_NAME',
      field: 'session_name',
      messageId: 'Nama sesi flash sale wajib diisi.',
      messageEn: 'Flash sale session name is required.',
    });
  }

  if (!session.product_note.trim()) {
    issues.push({
      code: 'MISSING_PRODUCT_NOTE',
      field: 'product_note',
      messageId: 'Catatan produk wajib diisi untuk verifikasi layar manual.',
      messageEn: 'Product note is required for manual screen verification.',
    });
  }

  if (devices.length === 0) {
    issues.push({
      code: 'NO_DEVICE',
      field: 'device_serial',
      messageId: 'Tidak ada perangkat Android yang terdeteksi melalui ADB.',
      messageEn: 'No Android device detected via ADB.',
    });
  } else if (!session.device_serial) {
    issues.push({
      code: 'DEVICE_NOT_SELECTED',
      field: 'device_serial',
      messageId:
        devices.length > 1
          ? 'Beberapa perangkat terhubung. Pilih satu perangkat secara eksplisit.'
          : 'Pilih perangkat Android terlebih dahulu.',
      messageEn:
        devices.length > 1
          ? 'Multiple devices connected. Explicitly select one device.'
          : 'Select an Android device first.',
    });
  } else {
    const selected = devices.find((d) => d.serial === session.device_serial);
    if (!selected) {
      issues.push({
        code: 'DEVICE_NOT_FOUND',
        field: 'device_serial',
        messageId: 'Perangkat yang dipilih sudah tidak terhubung.',
        messageEn: 'Selected device is no longer connected.',
      });
    } else if (selected.state === 'unauthorized') {
      issues.push({
        code: 'DEVICE_UNAUTHORIZED',
        field: 'device_serial',
        messageId: 'USB Debugging belum diotorisasi di layar ponsel Android.',
        messageEn: 'USB Debugging has not been authorized on the Android phone.',
      });
    } else if (selected.state !== 'authorized') {
      issues.push({
        code: 'DEVICE_NOT_READY',
        field: 'device_serial',
        messageId: `Status perangkat saat ini "${selected.state}". Hanya perangkat "authorized" yang diizinkan.`,
        messageEn: `Device status is "${selected.state}". Only "authorized" devices are permitted.`,
      });
    } else if (!selected.shopeeForeground) {
      issues.push({
        code: 'SHOPEE_NOT_OPEN',
        field: 'expected_app',
        messageId: 'Aplikasi Shopee belum terbuka di halaman produk target pada ponsel.',
        messageEn: 'Shopee app is not open on the target product page on the phone.',
      });
    }
  }

  if (!isChecklistComplete(checklist)) {
    issues.push({
      code: 'CHECKLIST_INCOMPLETE',
      field: 'checklist',
      messageId: 'Lengkapi seluruh 6 butir daftar periksa kesiapan sebelum validasi.',
      messageEn: 'Complete all 6 readiness checklist items before validation.',
    });
  }

  if (!rustServiceRunning) {
    issues.push({
      code: 'RUST_SERVICE_UNAVAILABLE',
      field: 'rust_service',
      messageId: 'Layanan eksekusi lokal Rust sedang tidak aktif.',
      messageEn: 'Local Rust execution service is unavailable.',
    });
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

export function canTransitionState(
  from: AssistantState,
  to: AssistantState
): boolean {
  // Any state can always transition to safe stopped or disconnected states
  if (to === 'DISCONNECTED' || to === 'FAILED_OR_CANCELLED') {
    return true;
  }

  const allowed: Record<AssistantState, AssistantState[]> = {
    DISCONNECTED: ['DEVICE_DETECTED', 'DEVICE_AUTHORIZED', 'SHOPEE_OPENED_BY_USER'],
    DEVICE_DETECTED: ['DEVICE_AUTHORIZED', 'SHOPEE_OPENED_BY_USER'],
    DEVICE_AUTHORIZED: ['DEVICE_DETECTED', 'SHOPEE_OPENED_BY_USER'],
    SHOPEE_OPENED_BY_USER: ['DEVICE_AUTHORIZED', 'SESSION_VALIDATED'],
    SESSION_VALIDATED: ['SHOPEE_OPENED_BY_USER', 'ARMED'],
    ARMED: ['SESSION_VALIDATED', 'ACTION_DISPATCHED'],
    ACTION_DISPATCHED: ['WAITING_FOR_USER_REVIEW'],
    WAITING_FOR_USER_REVIEW: ['USER_CONFIRMED_RESULT'],
    USER_CONFIRMED_RESULT: ['SHOPEE_OPENED_BY_USER', 'SESSION_VALIDATED'],
    FAILED_OR_CANCELLED: [
      'DEVICE_DETECTED',
      'DEVICE_AUTHORIZED',
      'SHOPEE_OPENED_BY_USER',
      'SESSION_VALIDATED',
    ],
  };

  return allowed[from]?.includes(to) ?? false;
}

export interface DispatchOutcomeEvaluation {
  nextState: AssistantState;
  safeStopTriggered: boolean;
  purchaseConfirmed: false;
  reasonCode: string;
  messageId: string;
  messageEn: string;
}

export function evaluatePostDispatchScreen(
  scenario: PhoneScreenScenario
): DispatchOutcomeEvaluation {
  switch (scenario) {
    case 'product_ready':
    case 'checkout_review':
      return {
        nextState: 'WAITING_FOR_USER_REVIEW',
        safeStopTriggered: false,
        purchaseConfirmed: false,
        reasonCode: 'HANDOFF_TO_USER',
        messageId:
          'Aksi lokal telah dikirim. Periksa layar ponsel Shopee dan selesaikan konfirmasi checkout/pembayaran secara manual.',
        messageEn:
          'Local action dispatched. Review the Shopee phone screen and complete checkout/payment confirmation manually.',
      };
    case 'captcha_challenge':
      return {
        nextState: 'FAILED_OR_CANCELLED',
        safeStopTriggered: true,
        purchaseConfirmed: false,
        reasonCode: 'SAFE_STOP_CAPTCHA',
        messageId:
          'Tantangan CAPTCHA terdeteksi di layar ponsel. Otomasi dihentikan aman — selesaikan langsung di ponsel tanpa melewati keamanan.',
        messageEn:
          'CAPTCHA challenge detected on phone. Automation safely stopped — handle directly on phone without bypassing.',
      };
    case 'virtual_queue':
      return {
        nextState: 'FAILED_OR_CANCELLED',
        safeStopTriggered: true,
        purchaseConfirmed: false,
        reasonCode: 'SAFE_STOP_QUEUE',
        messageId:
          'Antrean virtual Shopee aktif. Otomasi dihentikan aman dan kendali penuh dikembalikan ke pengguna.',
        messageEn:
          'Shopee virtual queue active. Automation safely stopped and full control handed back to user.',
      };
    case 'unexpected_screen':
      return {
        nextState: 'FAILED_OR_CANCELLED',
        safeStopTriggered: true,
        purchaseConfirmed: false,
        reasonCode: 'SAFE_STOP_UNEXPECTED_SCREEN',
        messageId:
          'Layar ponsel tidak sesuai dengan halaman produk yang diharapkan. Otomasi dihentikan aman untuk mencegah klik keliru.',
        messageEn:
          'Phone screen differs from expected product layout. Automation safely stopped to prevent stale coordinate taps.',
      };
    case 'shopee_closed':
      return {
        nextState: 'FAILED_OR_CANCELLED',
        safeStopTriggered: true,
        purchaseConfirmed: false,
        reasonCode: 'SAFE_STOP_APP_CLOSED',
        messageId:
          'Aplikasi Shopee tertutup atau berpindah ke latar belakang. Otomasi dihentikan aman.',
        messageEn:
          'Shopee app is closed or moved to background. Automation safely stopped.',
      };
  }
}
