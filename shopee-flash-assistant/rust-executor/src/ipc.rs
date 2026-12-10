use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;

use crate::adb::AdbBridge;
use crate::metrics::MonotonicTimer;
use crate::validation::{
    validate_request, validate_shopee_url, IpcRequest, IpcResponse, PROTOCOL_VERSION,
};

fn respond(
    timer: &MonotonicTimer,
    request_id: &str,
    status: &str,
    code: &str,
    message: String,
    device_connected: bool,
) -> IpcResponse {
    IpcResponse {
        protocol_version: PROTOCOL_VERSION,
        request_id: request_id.to_string(),
        status: status.to_string(),
        elapsed_ms: timer.elapsed_ms(),
        device_connected,
        purchase_confirmed: false,
        code: code.to_string(),
        message,
    }
}

pub fn handle_raw_line(line: &str, adb: &AdbBridge, token: Option<&str>) -> IpcResponse {
    let timer = MonotonicTimer::start();

    let req: IpcRequest = match serde_json::from_str(line) {
        Ok(parsed) => parsed,
        Err(err) => {
            return respond(
                &timer,
                "invalid",
                "rejected",
                "MALFORMED_JSON",
                format!("Malformed IPC JSON request: {}", err),
                false,
            );
        }
    };
    let rid = req.request_id.as_str();

    if let Err((code, msg)) = validate_request(&req, token) {
        return respond(&timer, rid, "rejected", &code, msg, false);
    }

    let serial = req.device_serial.as_str();
    match req.action.as_str() {
        "check_device" | "validate_session" => match adb.check_device(serial) {
            Ok(status) if status.connected => respond(
                &timer,
                rid,
                "accepted",
                "OK",
                format!("Action '{}' verified authorized device.", req.action),
                true,
            ),
            Ok(status) => respond(
                &timer,
                rid,
                "device_error",
                "ADB_DEVICE_NOT_AUTHORIZED",
                format!("ADB device state is '{}'.", status.state),
                false,
            ),
            Err(err) => respond(&timer, rid, "device_error", "ADB_EXEC_ERROR", err, false),
        },
        "get_device_info" => match adb.get_device_info(serial) {
            Ok(info) => respond(&timer, rid, "accepted", "OK", info, true),
            Err(err) => respond(&timer, rid, "device_error", "ADB_DEVICE_INFO_ERROR", err, false),
        },
        "open_shopee_url" => {
            let raw_url = req.shopee_url.as_deref().unwrap_or("");
            match validate_shopee_url(raw_url) {
                Ok(clean_url) => match adb.open_shopee_url(serial, &clean_url) {
                    Ok(msg) => respond(&timer, rid, "accepted", "SHOPEE_URL_OPENED", msg, true),
                    Err(err) => {
                        respond(&timer, rid, "device_error", "ADB_OPEN_URL_FAILED", err, false)
                    }
                },
                Err((code, msg)) => respond(&timer, rid, "rejected", &code, msg, false),
            }
        }
        "dispatch_user_approved_action" => match adb.dispatch_tap(serial, req.tap_x, req.tap_y) {
            Ok(msg) => respond(&timer, rid, "dispatched", "LOCAL_ACTION_DISPATCHED", msg, true),
            Err(err) => respond(&timer, rid, "device_error", "DISPATCH_FAILED", err, false),
        },
        "press_back" => match adb.press_back(serial) {
            Ok(msg) => respond(&timer, rid, "dispatched", "BACK_DISPATCHED", msg, true),
            Err(err) => respond(&timer, rid, "device_error", "DISPATCH_FAILED", err, false),
        },
        _ => respond(
            &timer,
            rid,
            "rejected",
            "UNKNOWN_OR_FORBIDDEN_ACTION",
            "Action not allowed.".to_string(),
            false,
        ),
    }
}

fn serve_connection(stream: TcpStream, adb: &AdbBridge, token: Option<&str>) {
    let _ = stream.set_nodelay(true);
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
            let response = handle_raw_line(trimmed, adb, token);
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

pub fn run_localhost_server(
    bind_addr: &str,
    adb_path: &str,
    token: Option<String>,
) -> std::io::Result<()> {
    let listener = TcpListener::bind(bind_addr)?;
    let adb = Arc::new(AdbBridge::new(adb_path));
    let token: Arc<Option<String>> = Arc::new(token);
    println!(
        "rust-executor listening on {} (protocol_version={}, adb={}, auth={})",
        bind_addr,
        PROTOCOL_VERSION,
        adb_path,
        if token.is_some() { "token" } else { "none" }
    );

    for stream in listener.incoming().flatten() {
        let adb = Arc::clone(&adb);
        let token = Arc::clone(&token);
        thread::spawn(move || serve_connection(stream, &adb, token.as_deref()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_requests_without_token() {
        let adb = AdbBridge::new("adb-binary-that-does-not-exist");
        let line = r#"{"protocol_version":1,"request_id":"r1","session_id":"s1","action":"check_device","device_serial":"ABC"}"#;
        let resp = handle_raw_line(line, &adb, Some("tok"));
        assert_eq!(resp.status, "rejected");
        assert_eq!(resp.code, "UNAUTHORIZED");
    }

    #[test]
    fn malformed_json_is_rejected() {
        let adb = AdbBridge::new("adb-binary-that-does-not-exist");
        let resp = handle_raw_line("{not json", &adb, None);
        assert_eq!(resp.code, "MALFORMED_JSON");
    }
}
