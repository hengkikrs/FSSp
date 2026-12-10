use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};

use crate::adb::AdbBridge;
use crate::metrics::MonotonicTimer;
use crate::validation::{
    validate_request, validate_shopee_url, IpcRequest, IpcResponse, PROTOCOL_VERSION,
};

pub fn handle_raw_line(line: &str, adb: &AdbBridge) -> IpcResponse {
    let timer = MonotonicTimer::start();

    let req: IpcRequest = match serde_json::from_str(line) {
        Ok(parsed) => parsed,
        Err(err) => {
            return IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: "invalid".to_string(),
                status: "rejected".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: false,
                purchase_confirmed: false,
                code: "MALFORMED_JSON".to_string(),
                message: format!("Malformed IPC JSON request: {}", err),
            };
        }
    };

    if let Err((code, msg)) = validate_request(&req) {
        return IpcResponse {
            protocol_version: PROTOCOL_VERSION,
            request_id: req.request_id,
            status: "rejected".to_string(),
            elapsed_ms: timer.elapsed_ms(),
            device_connected: false,
            purchase_confirmed: false,
            code,
            message: msg,
        };
    }

    match req.action.as_str() {
        "check_device" | "validate_session" => match adb.check_device(&req.device_serial) {
            Ok(status) if status.connected => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: req.request_id,
                status: "accepted".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: true,
                purchase_confirmed: false,
                code: "OK".to_string(),
                message: format!("Action '{}' verified authorized device.", req.action),
            },
            Ok(status) => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: req.request_id,
                status: "device_error".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: false,
                purchase_confirmed: false,
                code: "ADB_DEVICE_NOT_AUTHORIZED".to_string(),
                message: format!("ADB device state is '{}'.", status.state),
            },
            Err(err) => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: req.request_id,
                status: "device_error".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: false,
                purchase_confirmed: false,
                code: "ADB_EXEC_ERROR".to_string(),
                message: err,
            },
        },
        "get_device_info" => match adb.get_device_info(&req.device_serial) {
            Ok(info) => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: req.request_id,
                status: "accepted".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: true,
                purchase_confirmed: false,
                code: "OK".to_string(),
                message: info,
            },
            Err(err) => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: req.request_id,
                status: "device_error".to_string(),
                elapsed_ms: timer.elapsed_ms(),
                device_connected: false,
                purchase_confirmed: false,
                code: "ADB_DEVICE_INFO_ERROR".to_string(),
                message: err,
            },
        },
        "open_shopee_url" => {
            let raw_url = req.shopee_url.as_deref().unwrap_or("");
            match validate_shopee_url(raw_url) {
                Ok(clean_url) => match adb.open_shopee_url(&req.device_serial, &clean_url) {
                    Ok(msg) => IpcResponse {
                        protocol_version: PROTOCOL_VERSION,
                        request_id: req.request_id,
                        status: "accepted".to_string(),
                        elapsed_ms: timer.elapsed_ms(),
                        device_connected: true,
                        purchase_confirmed: false,
                        code: "SHOPEE_URL_OPENED".to_string(),
                        message: msg,
                    },
                    Err(err) => IpcResponse {
                        protocol_version: PROTOCOL_VERSION,
                        request_id: req.request_id,
                        status: "device_error".to_string(),
                        elapsed_ms: timer.elapsed_ms(),
                        device_connected: false,
                        purchase_confirmed: false,
                        code: "ADB_OPEN_URL_FAILED".to_string(),
                        message: err,
                    },
                },
                Err((code, msg)) => IpcResponse {
                    protocol_version: PROTOCOL_VERSION,
                    request_id: req.request_id,
                    status: "rejected".to_string(),
                    elapsed_ms: timer.elapsed_ms(),
                    device_connected: false,
                    purchase_confirmed: false,
                    code,
                    message: msg,
                },
            }
        }
        "dispatch_user_approved_action" => {
            match adb.dispatch_approved_tap(&req.device_serial, req.tap_x, req.tap_y) {
                Ok(msg) => IpcResponse {
                    protocol_version: PROTOCOL_VERSION,
                    request_id: req.request_id,
                    status: "dispatched".to_string(),
                    elapsed_ms: timer.elapsed_ms(),
                    device_connected: true,
                    purchase_confirmed: false,
                    code: "LOCAL_ACTION_DISPATCHED".to_string(),
                    message: msg,
                },
                Err(err) => IpcResponse {
                    protocol_version: PROTOCOL_VERSION,
                    request_id: req.request_id,
                    status: "device_error".to_string(),
                    elapsed_ms: timer.elapsed_ms(),
                    device_connected: false,
                    purchase_confirmed: false,
                    code: "DISPATCH_FAILED".to_string(),
                    message: err,
                },
            }
        }
        _ => IpcResponse {
            protocol_version: PROTOCOL_VERSION,
            request_id: req.request_id,
            status: "rejected".to_string(),
            elapsed_ms: timer.elapsed_ms(),
            device_connected: false,
            purchase_confirmed: false,
            code: "UNKNOWN_OR_FORBIDDEN_ACTION".to_string(),
            message: "Action not allowed.".to_string(),
        },
    }
}

fn serve_connection(stream: TcpStream, adb: &AdbBridge) {
    let mut writer = match stream.try_clone() {
        Ok(cloned) => cloned,
        Err(_) => return,
    };
    let mut reader = BufReader::new(stream);
    let mut line = String::new();

    while let Ok(bytes) = reader.read_line(&mut line) {
        if bytes == 0 {
            break;
        }
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            let response = handle_raw_line(trimmed, adb);
            if let Ok(serialized) = serde_json::to_string(&response) {
                if writeln!(writer, "{}", serialized).is_err() {
                    break;
                }
                let _ = writer.flush();
            }
        }
        line.clear();
    }
}

pub fn run_localhost_server(bind_addr: &str, adb_path: &str) -> std::io::Result<()> {
    let listener = TcpListener::bind(bind_addr)?;
    let adb = AdbBridge::new(adb_path);
    println!(
        "rust-executor listening on {} (protocol_version={}, adb={})",
        bind_addr, PROTOCOL_VERSION, adb_path
    );

    for incoming in listener.incoming() {
        if let Ok(stream) = incoming {
            serve_connection(stream, &adb);
        }
    }
    Ok(())
}
