import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionState,
  deriveDevicePhaseState,
  evaluatePostDispatchScreen,
  validateSaleSession,
} from './state-machine';
import {
  ALLOWLISTED_IPC_ACTIONS,
  buildScrcpyCommand,
  isAllowlistedAction,
  processRustIpcRequest,
  runLocalIpcBenchmark,
  validateShopeeUrl,
} from './ipc-validator';
import { buildZipArchive, isValidZipBytes } from './zip-builder';
import {
  formatAuditLogsAsJsonl,
  maskDeviceSerial,
  redactPayload,
  redactSensitiveText,
} from './redaction';
import type {
  AdbDevice,
  ReadinessChecklist,
  RustServiceConfig,
  SaleSession,
} from './types';

const AUTHORIZED_DEVICE: AdbDevice = {
  serial: 'R5CW40ABC12',
  model: 'SM-S928B',
  product: 'Samsung Galaxy S24 Ultra',
  androidVersion: '14',
  usbPort: 'USB3-Port2',
  state: 'authorized',
  transport: 'simulator',
  shopeeForeground: true,
  screenResolution: '1440x3120',
  adbVersion: '35.0.2',
};

const SECOND_DEVICE: AdbDevice = {
  serial: '89AX0Z441K',
  model: 'Pixel 8 Pro',
  product: 'Google Pixel 8 Pro',
  androidVersion: '15',
  usbPort: 'USB3-Port4',
  state: 'authorized',
  transport: 'simulator',
  shopeeForeground: false,
  screenResolution: '1344x2992',
  adbVersion: '35.0.2',
};

const COMPLETE_CHECKLIST: ReadinessChecklist = {
  usbDebuggingEnabled: true,
  deviceAuthorizedOnPhone: true,
  shopeeSignedInManually: true,
  productPageOpenVerified: true,
  screenLayoutChecked: true,
  complianceAcknowledged: true,
};

const VALID_SESSION: SaleSession = {
  session_id: 'session-0001',
  session_name: 'Flash Sale 12.12 — Audio',
  product_note: 'Sony WH-1000XM5 Midnight Blue — Varian Resmi',
  shopee_url: 'https://shopee.co.id/product/123456/789012345',
  device_serial: 'R5CW40ABC12',
  expected_app: 'Shopee',
  planned_sale_time: '12:00:00',
  armed: false,
  requires_user_confirmation: true,
  validated_at: null,
};

const WARM_RUST_SERVICE: RustServiceConfig = {
  running: true,
  simulateTimeout: false,
  transport: 'windows_named_pipe',
  endpoint: '\\\\.\\pipe\\shopee-flash-assistant-v1',
  protocolVersion: 1,
  pid: 4812,
  uptimeSeconds: 184,
};

test('multi-device detection never silently selects a device', () => {
  const phase = deriveDevicePhaseState([AUTHORIZED_DEVICE, SECOND_DEVICE], null);
  assert.equal(phase, 'DEVICE_DETECTED');

  const validation = validateSaleSession({
    session: { ...VALID_SESSION, device_serial: null },
    devices: [AUTHORIZED_DEVICE, SECOND_DEVICE],
    checklist: COMPLETE_CHECKLIST,
    rustServiceRunning: true,
  });

  assert.equal(validation.valid, false);
  assert.ok(validation.issues.some((i) => i.code === 'DEVICE_NOT_SELECTED'));
});

test('session validation succeeds only when device authorized, Shopee open, checklist complete, and Rust warm', () => {
  const ok = validateSaleSession({
    session: VALID_SESSION,
    devices: [AUTHORIZED_DEVICE],
    checklist: COMPLETE_CHECKLIST,
    rustServiceRunning: true,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.issues.length, 0);

  const missingNote = validateSaleSession({
    session: { ...VALID_SESSION, product_note: '   ' },
    devices: [AUTHORIZED_DEVICE],
    checklist: COMPLETE_CHECKLIST,
    rustServiceRunning: true,
  });
  assert.equal(missingNote.valid, false);
  assert.ok(missingNote.issues.some((i) => i.code === 'MISSING_PRODUCT_NOTE'));

  const unauthorized = validateSaleSession({
    session: VALID_SESSION,
    devices: [{ ...AUTHORIZED_DEVICE, state: 'unauthorized' }],
    checklist: COMPLETE_CHECKLIST,
    rustServiceRunning: true,
  });
  assert.equal(unauthorized.valid, false);
  assert.ok(unauthorized.issues.some((i) => i.code === 'DEVICE_UNAUTHORIZED'));

  const rustDown = validateSaleSession({
    session: VALID_SESSION,
    devices: [AUTHORIZED_DEVICE],
    checklist: COMPLETE_CHECKLIST,
    rustServiceRunning: false,
  });
  assert.equal(rustDown.valid, false);
  assert.ok(rustDown.issues.some((i) => i.code === 'RUST_SERVICE_UNAVAILABLE'));
});

test('state transitions follow PRD Section 9 and enforce safe stops', () => {
  assert.equal(canTransitionState('DISCONNECTED', 'ARMED'), false);
  assert.equal(canTransitionState('SHOPEE_OPENED_BY_USER', 'SESSION_VALIDATED'), true);
  assert.equal(canTransitionState('SESSION_VALIDATED', 'ARMED'), true);
  assert.equal(canTransitionState('ARMED', 'ACTION_DISPATCHED'), true);
  assert.equal(canTransitionState('ACTION_DISPATCHED', 'WAITING_FOR_USER_REVIEW'), true);
  assert.equal(canTransitionState('ACTION_DISPATCHED', 'USER_CONFIRMED_RESULT'), false);
  assert.equal(canTransitionState('WAITING_FOR_USER_REVIEW', 'USER_CONFIRMED_RESULT'), true);
  // Any state can always drop to DISCONNECTED or FAILED_OR_CANCELLED safely
  assert.equal(canTransitionState('ARMED', 'FAILED_OR_CANCELLED'), true);
  assert.equal(canTransitionState('ARMED', 'DISCONNECTED'), true);
});

test('Rust IPC validator rejects unknown actions, invalid serials, and un-armed dispatch', () => {
  assert.equal(ALLOWLISTED_IPC_ACTIONS.length, 5);
  assert.equal(isAllowlistedAction('check_device'), true);
  assert.equal(isAllowlistedAction('open_shopee_url'), true);
  assert.equal(isAllowlistedAction('shell_exec'), false);
  assert.equal(isAllowlistedAction('bypass_captcha'), false);

  const unknownResp = processRustIpcRequest({
    request: {
      protocol_version: 1,
      request_id: 'req-99',
      session_id: 'session-0001',
      action: 'shell_exec',
      device_serial: 'R5CW40ABC12',
    },
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    sessionArmed: true,
  });
  assert.equal(unknownResp.status, 'rejected');
  assert.equal(unknownResp.code, 'UNKNOWN_OR_FORBIDDEN_ACTION');
  assert.equal(unknownResp.purchase_confirmed, false);

  const badSerial = processRustIpcRequest({
    request: {
      protocol_version: 1,
      request_id: 'req-100',
      session_id: 'session-0001',
      action: 'check_device',
      device_serial: 'bad; rm -rf /',
    },
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    sessionArmed: false,
  });
  assert.equal(badSerial.status, 'rejected');
  assert.equal(badSerial.code, 'INVALID_DEVICE_SERIAL');

  const unarmedDispatch = processRustIpcRequest({
    request: {
      protocol_version: 1,
      request_id: 'req-101',
      session_id: 'session-0001',
      action: 'dispatch_user_approved_action',
      device_serial: 'R5CW40ABC12',
      user_triggered: true,
    },
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    sessionArmed: false,
  });
  assert.equal(unarmedDispatch.status, 'rejected');
  assert.equal(unarmedDispatch.code, 'REQUIRES_ARMED_EXPLICIT_TRIGGER');
});

test('dispatch never infers purchase_confirmed and challenges trigger safe stop', () => {
  const dispatched = processRustIpcRequest({
    request: {
      protocol_version: 1,
      request_id: 'req-201',
      session_id: 'session-0001',
      action: 'dispatch_user_approved_action',
      device_serial: 'R5CW40ABC12',
      user_triggered: true,
    },
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    sessionArmed: true,
  });
  assert.equal(dispatched.status, 'dispatched');
  assert.equal(dispatched.purchase_confirmed, false);

  const captcha = evaluatePostDispatchScreen('captcha_challenge');
  assert.equal(captcha.safeStopTriggered, true);
  assert.equal(captcha.nextState, 'FAILED_OR_CANCELLED');
  assert.equal(captcha.purchaseConfirmed, false);

  const queue = evaluatePostDispatchScreen('virtual_queue');
  assert.equal(queue.safeStopTriggered, true);
  assert.equal(queue.nextState, 'FAILED_OR_CANCELLED');

  const review = evaluatePostDispatchScreen('checkout_review');
  assert.equal(review.safeStopTriggered, false);
  assert.equal(review.nextState, 'WAITING_FOR_USER_REVIEW');
  assert.equal(review.purchaseConfirmed, false);
});

test('audit log redaction strips passwords, OTPs, cookies, tokens, cards, and masks serials', () => {
  const sample =
    'Login password=MySecret123 otp=849201 token=abcDEF123456 email user@example.com phone 081234567890';
  const res = redactSensitiveText(sample);
  assert.equal(res.redacted, true);
  assert.equal(res.sanitized.includes('MySecret123'), false);
  assert.equal(res.sanitized.includes('849201'), false);
  assert.equal(res.sanitized.includes('abcDEF123456'), false);
  assert.equal(res.sanitized.includes('user@example.com'), false);
  assert.equal(res.sanitized.includes('081234567890'), false);

  assert.equal(maskDeviceSerial('R5CW40ABC12'), 'R5C***C12');

  const payload = redactPayload({
    device_serial: 'R5CW40ABC12',
    cookie: 'SPC_EC=secret',
    session_name: 'Flash Sale',
  });
  assert.equal(payload.redacted, true);
  assert.equal(payload.sanitized?.cookie, '[REDACTED]');
  assert.equal(payload.sanitized?.device_serial, 'R5C***C12');

  const jsonl = formatAuditLogsAsJsonl([
    {
      id: 'log-1',
      timestamp: '2026-12-04T12:00:00.000Z',
      monotonic_ms: 100,
      severity: 'info',
      category: 'session',
      event: 'SESSION_VALIDATED',
      message: 'Validated cleanly',
      redacted: false,
    },
  ]);
  assert.equal(JSON.parse(jsonl).event, 'SESSION_VALIDATED');
});

test('500-request local IPC benchmark computes ordered percentiles with zero real orders', () => {
  const bench = runLocalIpcBenchmark({
    count: 500,
    actionType: 'check_device',
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    deviceSerial: 'R5CW40ABC12',
    sessionId: 'session-0001',
  });

  assert.equal(bench.totalRequests, 500);
  assert.equal(bench.ordersPlaced, 0);
  assert.equal(bench.errorCount, 0);
  assert.ok(bench.minMs <= bench.p50Ms);
  assert.ok(bench.p50Ms <= bench.p95Ms);
  assert.ok(bench.p95Ms <= bench.p99Ms);
  assert.ok(bench.p99Ms <= bench.maxMs);
  const bucketTotal = bench.buckets.reduce((acc, b) => acc + b.count, 0);
  assert.equal(bucketTotal, 500);
});

test('Shopee URL validation, scrcpy command builder, and ZIP builder enforce strict safety', () => {
  assert.equal(
    validateShopeeUrl('https://shopee.co.id/product/12345/67890').valid,
    true
  );
  assert.equal(
    validateShopeeUrl('https://s.shopee.co.id/abcDEF12').valid,
    true
  );
  assert.equal(
    validateShopeeUrl('https://evil.example/shopee.co.id').valid,
    false
  );
  assert.equal(
    validateShopeeUrl('https://shopee.co.id/item;rm -rf /').valid,
    false
  );
  assert.equal(validateShopeeUrl('javascript:alert(1)').valid, false);

  const openOk = processRustIpcRequest({
    request: {
      protocol_version: 1,
      request_id: 'req-301',
      session_id: 'session-0001',
      action: 'open_shopee_url',
      device_serial: 'R5CW40ABC12',
      shopee_url: 'https://shopee.co.id/product/12345/67890',
    },
    service: WARM_RUST_SERVICE,
    devices: [AUTHORIZED_DEVICE],
    sessionArmed: false,
  });
  assert.equal(openOk.status, 'accepted');
  assert.equal(openOk.code, 'SHOPEE_URL_OPENED');

  const cmd = buildScrcpyCommand('R5CW40ABC12', 'Galaxy S24');
  assert.ok(cmd.includes('scrcpy --serial R5CW40ABC12'));
  assert.ok(cmd.includes('--always-on-top'));

  const zip = buildZipArchive([
    { name: 'shopee-flash-assistant/README.md', content: '# Test\nLine2' },
    { name: 'shopee-flash-assistant/run-assistant.bat', content: '@echo off\necho hi\n' },
  ]);
  // Valid PKZIP local file header magic bytes "PK\x03\x04" and valid EOCD
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  assert.equal(isValidZipBytes(zip), true);
  // HTML error/login pages must never pass ZIP validation
  assert.equal(
    isValidZipBytes(new TextEncoder().encode('<!DOCTYPE html><html><body>Login</body></html>')),
    false
  );
  // Batch files must be normalized to Windows CRLF inside the archive
  const zipText = new TextDecoder().decode(zip);
  assert.ok(zipText.includes('shopee-flash-assistant/'));
  assert.ok(zipText.includes('@echo off\r\necho hi\r\n'));
});

test('Windows .ps1 and .bat installer scripts are strictly pure ASCII for PowerShell 5.1', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  for (const script of ['install-windows.ps1', 'install-windows.bat', 'run-assistant.bat']) {
    const raw = fs.readFileSync(path.join(process.cwd(), 'shopee-flash-assistant', script));
    for (let i = 0; i < raw.length; i++) {
      assert.ok(
        raw[i] <= 0x7f,
        `${script} contains non-ASCII byte 0x${raw[i].toString(16)} at offset ${i}`
      );
    }
  }
});

test('dry-run Flash Sale OCR simulator tracks scroll dynamically and enforces CAPTCHA + manual checkout boundaries', async () => {
  const { advanceDryRunStep, computeDynamicOcrPosition } = await import(
    './flash-sale-simulator'
  );

  const posTop = computeDynamicOcrPosition('FLASH_SALE_LIST', 0);
  const posScrolled = computeDynamicOcrPosition('FLASH_SALE_LIST', 300);
  assert.notEqual(posTop.centerY, posScrolled.centerY);

  const step1 = advanceDryRunStep({
    currentStage: 'FLASH_SALE_LIST',
    scrollOffsetPx: 120,
    injectCaptcha: true,
    captchaSolvedManually: false,
  });
  assert.equal(step1.nextStage, 'PRODUCT_PAGE');

  const step2 = advanceDryRunStep({
    currentStage: 'PRODUCT_PAGE',
    scrollOffsetPx: 120,
    injectCaptcha: true,
    captchaSolvedManually: false,
  });
  assert.equal(step2.nextStage, 'VARIANT_SHEET');

  // With CAPTCHA active, assistant MUST stop on CAPTCHA_CHALLENGE and never bypass
  const step3 = advanceDryRunStep({
    currentStage: 'VARIANT_SHEET',
    scrollOffsetPx: 120,
    injectCaptcha: true,
    captchaSolvedManually: false,
  });
  assert.equal(step3.nextStage, 'CAPTCHA_CHALLENGE');
  assert.equal(step3.ocrHit.actionBlocked, true);

  // Attempting to advance while CAPTCHA is unsolved stays safely blocked
  const blockedCaptcha = advanceDryRunStep({
    currentStage: 'CAPTCHA_CHALLENGE',
    scrollOffsetPx: 120,
    injectCaptcha: true,
    captchaSolvedManually: false,
  });
  assert.equal(blockedCaptcha.nextStage, 'CAPTCHA_CHALLENGE');

  // At CHECKOUT_REVIEW, assistant MUST refuse to auto-advance to purchase confirmation
  const blockedCheckout = advanceDryRunStep({
    currentStage: 'CHECKOUT_REVIEW',
    scrollOffsetPx: 120,
    injectCaptcha: false,
    captchaSolvedManually: true,
  });
  assert.equal(blockedCheckout.nextStage, 'CHECKOUT_REVIEW');
  assert.equal(blockedCheckout.ocrHit.actionBlocked, true);
});
