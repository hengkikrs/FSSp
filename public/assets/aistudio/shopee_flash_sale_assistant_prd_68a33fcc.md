# Shopee Flash Sale Assistant — PRD & Technical Architecture

**Project type:** Android-assisted shopping automation  
**Target platform:** Windows 10/11 + Android  
**Primary language:** Python  
**Execution component:** Rust  
**Device connection:** ADB over USB debugging  
**Development assistant:** Google AI Studio  
**Document version:** 1.0  
**Status:** Initial technical specification

---

## 1. Project Overview

Build a desktop application that helps a user prepare and execute a fast, user-supervised Shopee flash-sale purchase flow on an Android phone connected through USB debugging.

The application uses Python for orchestration, configuration, product/session management, monitoring, and logs. A Rust component handles latency-sensitive local operations and ADB command dispatch.

The system must remain within Shopee's applicable terms and must not bypass CAPTCHA, queues, purchase limits, authentication, payment confirmation, or anti-bot protections. The user remains responsible for final purchase and payment confirmation wherever the app or platform requires it.

### 1.1 Primary goals

- Detect and validate the connected Android device before a sale.
- Let the user prepare a product and sale session in advance.
- Minimize avoidable local overhead between a user-authorized trigger and an ADB interaction.
- Provide a clear status for each stage: ready, triggered, action dispatched, app response observed, and completed/failed.
- Keep an auditable log of actions and timings.
- Recover safely from device disconnects, stale coordinates, app crashes, and unexpected screens.

### 1.2 Non-goals

- Guaranteeing a successful order or a sub-second server-side checkout.
- Automating payment, entering OTPs, or storing payment credentials.
- Bypassing CAPTCHA, virtual queues, rate limits, purchase limits, or anti-bot detection.
- Exploiting private APIs, reverse-engineering protected endpoints, or modifying Shopee app traffic.
- Running unattended purchasing loops or retrying purchases without user confirmation.

---

## 2. Performance Requirements

### 2.1 Define the latency target correctly

A “buy under one second” claim must distinguish local command dispatch from a completed purchase.

| Measurement | Target | Notes |
|---|---:|---|
| User trigger to local handler | < 50 ms | Warm process, no UI startup |
| Rust command preparation | < 20 ms | In-memory configuration |
| ADB command dispatch | Measure; optimize | USB and Android scheduling affect this |
| Visible app response | No guarantee | Depends on Android and Shopee |
| Order confirmation | No guarantee | Server, stock, network, and checkout dependent |

The application must report measured timings rather than claim that an order completed within a fixed time.

### 2.2 Performance principles

- Keep Python and Rust processes running before the sale.
- Establish and validate the ADB connection before the sale.
- Avoid launching a new process for every small operation.
- Avoid taking screenshots in the critical path unless required for safety.
- Do not use stale screen coordinates. Validate the current screen and layout before dispatching a tap.
- Prefer a user-visible, explicitly armed action over background polling or repeated purchase attempts.
- Record timestamps with a monotonic clock.

---

## 3. User Workflow

### Preparation

1. Connect the Android phone to the Windows PC using a USB cable.
2. Enable Android Developer Options and USB debugging.
3. Accept the device authorization prompt on the phone.
4. Open Shopee and sign in manually.
5. Navigate to the desired product and sale page manually.
6. In the desktop app, select the detected device and create a sale session.
7. Record product/session notes and verify that the phone is showing the expected product.
8. Run the readiness check.

### Sale moment

1. The user arms the session.
2. The app verifies that the device is still connected and the session is still valid.
3. The user presses the explicit purchase-action control.
4. Rust dispatches the permitted local interaction to the connected device.
5. The user reviews the resulting Shopee screen and completes any required platform confirmation manually.
6. The app records observed status and timings.

### Recovery

If the screen differs from the expected state, the device disconnects, or the app displays a challenge or queue, stop automation and hand control back to the user. Do not attempt to bypass the challenge.

---

## 4. High-Level Architecture

```text
+-----------------------------------------------------------+
|                 Windows Desktop Application              |
|                                                           |
|  +----------------------+   +---------------------------+ |
|  | Python Orchestrator  |   | UI / Session Manager      | |
|  | - configuration      |   | - device status           | |
|  | - sale session       |   | - readiness indicator     | |
|  | - scheduling         |   | - explicit user trigger   | |
|  | - logs / metrics     |   | - result display           | |
|  +-----------+----------+   +---------------------------+ |
|              |                                            |
|              | local IPC (named pipe or localhost socket) |
|              v                                            |
|  +-----------------------------------------------------+  |
|  | Rust Execution Service                              |  |
|  | - persistent process                                |  |
|  | - ADB connection check                              |  |
|  | - command validation                                |  |
|  | - dispatch timing                                   |  |
|  | - structured result                                 |  |
|  +--------------------------+--------------------------+  |
+-----------------------------|-----------------------------+
                              |
                         USB / ADB
                              |
                              v
                   +----------------------+
                   | Android Device       |
                   | - Shopee app         |
                   | - user session       |
                   | - user confirmation  |
                   +----------------------+
```

### Component responsibilities

**Python**
- Owns application state and configuration.
- Manages sale sessions and user interface.
- Validates session data before arming.
- Sends a narrowly scoped action request to Rust.
- Receives execution results and writes logs.
- Never stores passwords, OTPs, or payment credentials.

**Rust**
- Runs as a persistent local service.
- Validates every request against an allowlist of supported actions.
- Checks ADB device state.
- Dispatches only the approved, user-triggered local interaction.
- Returns structured status and elapsed time.
- Does not implement hidden API calls or anti-detection behavior.

**ADB**
- Provides the authorized USB debugging transport.
- Is used for device discovery, connection checks, and permitted local device interaction.
- Must not be used to extract credentials or interfere with Shopee's security controls.

---

## 5. Recommended Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Desktop UI | PySide6 | Windows desktop interface |
| Application logic | Python 3.12+ | Orchestration and session state |
| Execution service | Rust stable | Low-overhead local command dispatch |
| ADB | Android Platform Tools | USB device communication |
| IPC | Named pipes or localhost TCP | Python ↔ Rust communication |
| Configuration | TOML or JSON | Device and session configuration |
| Logging | Python logging + JSON Lines | Diagnostics and audit trail |
| Packaging | PyInstaller + Rust release binary | Windows distribution |
| Tests | pytest + Rust unit tests | Functional and performance testing |

Pin dependency versions for reproducible builds. Keep ADB Platform Tools separately updateable.

---

## 6. Suggested Project Structure

```text
shopee-flash-assistant/
├── README.md
├── pyproject.toml
├── config/
│   └── app.example.toml
├── app/
│   ├── main.py
│   ├── state.py
│   ├── session_manager.py
│   ├── device_manager.py
│   ├── scheduler.py
│   ├── rust_client.py
│   ├── metrics.py
│   ├── audit_log.py
│   └── ui/
│       ├── main_window.py
│       ├── device_panel.py
│       └── session_panel.py
├── rust-executor/
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs
│       ├── ipc.rs
│       ├── adb.rs
│       ├── validation.rs
│       └── metrics.rs
├── tests/
│   ├── test_session_manager.py
│   ├── test_device_manager.py
│   └── test_safety_rules.py
├── docs/
│   ├── ARCHITECTURE.md
│   ├── SECURITY.md
│   └── BENCHMARKS.md
└── logs/
```

---

## 7. Application Modules

### 7.1 Device Manager

Responsibilities:
- Locate the ADB executable.
- Run device discovery before a session.
- Show serial number and connection state.
- Detect unauthorized, offline, and disconnected states.
- Require the user to authorize the device on its screen.
- Refuse to arm a session if the device is not in an approved state.

Example diagnostic commands:

```powershell
adb version
adb devices -l
```

Do not silently select an arbitrary device when multiple devices are connected. Require an explicit selection.

### 7.2 Sale Session Manager

A session should contain only non-sensitive information:

```json
{
  "session_name": "Flash sale session",
  "product_note": "User-provided product description",
  "device_serial": "USER_SELECTED_DEVICE",
  "expected_app": "Shopee",
  "armed": false,
  "requires_user_confirmation": true
}
```

Do not assume a product URL, screen coordinate, or product identifier remains valid indefinitely. Require the user to re-check the product and screen before arming.

### 7.3 Scheduler

- Use a monotonic clock for measuring elapsed time.
- Use system time only to display the planned sale time.
- Warn if Windows time synchronization is unavailable.
- Do not trigger a purchase automatically in the background.
- At the planned time, notify the user and require an explicit action.

### 7.4 Rust Execution Service

Responsibilities:
- Start once and remain available.
- Accept requests only from the local Python application.
- Validate request schema and session state.
- Confirm the selected ADB device is still connected.
- Dispatch an approved action only after a fresh user trigger.
- Return `accepted`, `dispatched`, `rejected`, or `device_error`.
- Include a monotonic elapsed-time measurement.

Example response:

```json
{
  "request_id": "local-generated-id",
  "status": "dispatched",
  "elapsed_ms": 18,
  "device_connected": true,
  "purchase_confirmed": false,
  "message": "Local action dispatched; check the phone."
}
```

`purchase_confirmed` must never be inferred merely because an ADB command succeeded.

### 7.5 Monitoring and Audit Log

Record:
- Session creation and arming.
- Device connection changes.
- User-trigger timestamp.
- Rust request accepted/rejected.
- ADB dispatch result.
- Observed app state, if available through permitted means.
- User-reported final outcome.

Never log passwords, OTPs, payment data, cookies, access tokens, or private account information.

---

## 8. Python ↔ Rust Interface

Use a small, versioned JSON request protocol over a local named pipe or localhost socket.

Example request:

```json
{
  "protocol_version": 1,
  "request_id": "req-0001",
  "session_id": "session-0001",
  "action": "check_device",
  "device_serial": "USER_SELECTED_DEVICE"
}
```

Example response:

```json
{
  "protocol_version": 1,
  "request_id": "req-0001",
  "status": "accepted",
  "device_connected": true,
  "elapsed_ms": 4
}
```

Initial allowlisted actions:
- `check_device`
- `get_device_info`
- `validate_session`
- `dispatch_user_approved_action`

Reject unknown actions. Do not expose a general-purpose shell command endpoint to the Python UI.

---

## 9. State Machine

```text
DISCONNECTED
     |
     v
DEVICE_DETECTED
     |
     v
DEVICE_AUTHORIZED
     |
     v
SHOPEE_OPENED_BY_USER
     |
     v
SESSION_VALIDATED
     |
     v
ARMED
     |
     | explicit user action
     v
ACTION_DISPATCHED
     |
     v
WAITING_FOR_USER_REVIEW
     |
     +------> USER_CONFIRMED_RESULT
     |
     +------> FAILED / CANCELLED
```

Any device disconnect, unexpected screen, security challenge, or invalid session must move the application to a safe stopped state.

---

## 10. User Interface Requirements

Main window should show:

- ADB status: connected / unauthorized / offline / disconnected.
- Selected device.
- Shopee session readiness.
- Planned sale time and local clock.
- Session notes.
- Arm / disarm control.
- A prominent user-triggered action control.
- Live event log.
- Timing metrics: trigger-to-handler, IPC round trip, and ADB dispatch.
- Final result marked as user-confirmed or unconfirmed.

The UI must clearly distinguish **command dispatched** from **order successfully placed**.

---

## 11. Security and Compliance

Mandatory controls:

1. User manually signs in to Shopee.
2. Never collect or store Shopee passwords, OTPs, cookies, or payment credentials.
3. Never bypass CAPTCHA, queues, purchase limits, or anti-bot systems.
4. Never use private or undocumented purchase APIs.
5. Never automate payment or final confirmation.
6. Stop when a challenge, queue, or unexpected security screen appears.
7. Require a fresh explicit user action for each purchase attempt.
8. Do not run unattended purchase loops.
9. Keep logs local and redact device/account-sensitive data.
10. Review Shopee's current terms and applicable rules before use.

---

## 12. Testing Plan

### Unit tests
- Session validation.
- State transitions.
- Invalid device serial rejection.
- Unknown IPC action rejection.
- Safe-stop behavior.
- Log redaction.

### Integration tests
- No device connected.
- One authorized device.
- Multiple connected devices.
- Device disconnect during readiness check.
- Shopee closed or not yet opened.
- Unexpected screen.
- Rust service unavailable.
- IPC timeout.

### Performance tests
Measure at least 500 local test requests with no purchase action. Report:
- Median (p50).
- p95.
- p99.
- Maximum.
- Error rate.

Benchmark on the actual Windows PC, USB cable, Android model, and ADB version intended for use. Do not benchmark by placing repeated real orders.

---

## 13. Development Roadmap

### Phase 1 — Environment and device detection
- Install Python, Rust, and Android Platform Tools.
- Create the repository.
- Implement ADB discovery and device status.
- Add device selection and authorization diagnostics.

**Deliverable:** desktop app can reliably detect the selected Android device.

### Phase 2 — Python application foundation
- Build the PySide6 interface.
- Implement session creation and validation.
- Add configuration and structured logs.
- Add a manual readiness checklist.

**Deliverable:** user can prepare and validate a sale session.

### Phase 3 — Rust service
- Create persistent Rust process.
- Implement versioned local IPC.
- Add request validation and ADB connection checks.
- Add dispatch timing and structured responses.

**Deliverable:** Python can communicate with Rust and receive measured local execution results.

### Phase 4 — Supervised device interaction
- Implement only the approved, user-triggered local action.
- Require fresh readiness validation.
- Hand off to the user for all platform challenges and purchase/payment confirmation.
- Add safe-stop and cancellation behavior.

**Deliverable:** supervised local interaction with clear user handoff.

### Phase 5 — Benchmarking and packaging
- Run automated tests.
- Measure p50/p95/p99 dispatch latency.
- Test disconnect and recovery cases.
- Package the Windows application.
- Write setup and troubleshooting guides.

**Deliverable:** documented, testable Windows application.

---

## 14. Google AI Studio Build Instructions

Use Google AI Studio as a coding assistant to generate and refine the project. It is not the runtime for USB ADB execution: the finished application runs locally on Windows.

Recommended implementation order:

1. Ask the coding assistant to generate the repository skeleton and README.
2. Implement Python device discovery and test it with a real Android device.
3. Implement the Rust service and local IPC protocol.
4. Add the desktop UI and session manager.
5. Add supervised action dispatch and safe-stop rules.
6. Generate unit and integration tests.
7. Benchmark on the target hardware.
8. Review every generated command and dependency before running it.

### Master prompt for Google AI Studio

```text
Act as a senior Windows desktop, Python, Rust, and Android ADB engineer.

Build a Windows 10/11 desktop application named Shopee Flash Sale Assistant.

Architecture:
- Python 3.12+ with PySide6 for desktop UI, orchestration, configuration,
  session management, scheduling notifications, logging, and metrics.
- Rust stable for a persistent local execution service.
- Android Platform Tools (ADB) over USB debugging for device discovery,
  connection checks, and narrowly scoped user-approved local interaction.
- Versioned JSON IPC over a Windows named pipe or localhost socket.

Requirements:
1. Detect ADB and list connected Android devices.
2. Require explicit device selection and authorized USB debugging.
3. Let the user prepare a sale session and manually open the product in Shopee.
4. Validate device connection and session readiness before arming.
5. Require a fresh explicit user action for each purchase attempt.
6. Rust must validate all IPC requests and allow only predefined actions.
7. Record trigger, IPC, and ADB dispatch latency using monotonic clocks.
8. Clearly distinguish command dispatch from successful order confirmation.
9. Hand control back to the user for CAPTCHA, queues, checkout review,
   purchase confirmation, and payment.
10. Stop safely on unexpected screens, device disconnects, or security challenges.
11. Never store passwords, OTPs, cookies, payment credentials, or session tokens.
12. Never bypass CAPTCHA, queues, rate limits, purchase limits, or anti-bot systems.
13. Never call private or undocumented Shopee purchase APIs.
14. Do not implement unattended purchase loops or automatic payment.

Engineering requirements:
- Use typed Python models and Rust structs.
- Add unit and integration tests.
- Use structured, redacted logs.
- Add timeouts and explicit error handling.
- Keep the Rust process warm rather than spawning it for each request.
- Do not claim that a completed purchase can be guaranteed in under one second.
- Generate one module at a time, explain its purpose, and provide commands
  to build and test it on Windows PowerShell.

Start by generating the repository structure, dependency files, and
the ADB device discovery module. Do not generate the entire project in one file.
```

---

## 15. Acceptance Criteria

The first usable version is accepted when:

- [ ] Windows app starts without errors.
- [ ] ADB is detected or a clear installation error is shown.
- [ ] Authorized Android device is detected and selectable.
- [ ] Multiple devices are handled safely.
- [ ] User can create, validate, arm, and disarm a session.
- [ ] Python communicates with the persistent Rust service.
- [ ] Unknown IPC requests are rejected.
- [ ] A user-triggered action reports dispatch status and measured latency.
- [ ] Unexpected states and disconnects cause a safe stop.
- [ ] Purchase confirmation is never falsely inferred from command dispatch.
- [ ] Logs redact sensitive information.
- [ ] Tests and benchmark results are documented.

---

## 16. Important Technical Reality

Rust can reduce local processing overhead, but it cannot make the Shopee server, Android UI thread, mobile network, stock reservation, or payment system respond faster.

The useful engineering target is therefore **low and measurable local dispatch latency**, not a promise of a completed purchase in less than one second. Optimize only after collecting benchmark data on the actual device and PC.
