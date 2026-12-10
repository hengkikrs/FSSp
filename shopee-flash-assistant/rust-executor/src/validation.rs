use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u8 = 1;

pub const ALLOWLISTED_ACTIONS: [&str; 5] = [
    "check_device",
    "get_device_info",
    "validate_session",
    "open_shopee_url",
    "dispatch_user_approved_action",
];

pub const ALLOWED_SHOPEE_HOSTS: [&str; 10] = [
    "shopee.co.id",
    "www.shopee.co.id",
    "s.shopee.co.id",
    "shp.ee",
    "shopee.com",
    "www.shopee.com",
    "shopee.sg",
    "shopee.com.my",
    "shopee.ph",
    "shopee.vn",
];

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct IpcRequest {
    pub protocol_version: u8,
    pub request_id: String,
    pub session_id: String,
    pub action: String,
    pub device_serial: String,
    #[serde(default)]
    pub user_triggered: bool,
    #[serde(default)]
    pub shopee_url: Option<String>,
    #[serde(default)]
    pub tap_x: Option<u32>,
    #[serde(default)]
    pub tap_y: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct IpcResponse {
    pub protocol_version: u8,
    pub request_id: String,
    pub status: String,
    pub elapsed_ms: f64,
    pub device_connected: bool,
    pub purchase_confirmed: bool,
    pub code: String,
    pub message: String,
}

pub fn validate_shopee_url(raw: &str) -> Result<String, (String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err((
            "INVALID_SHOPEE_URL".to_string(),
            "Shopee URL must be between 1 and 512 characters".to_string(),
        ));
    }

    if !trimmed.starts_with("https://") {
        return Err((
            "INVALID_SHOPEE_URL_SCHEME".to_string(),
            "Only https:// Shopee URLs are permitted".to_string(),
        ));
    }

    // Reject shell metacharacters, whitespace, quotes, and control characters
    let safe_chars = trimmed.chars().all(|c| {
        c.is_ascii_alphanumeric()
            || matches!(c, ':' | '/' | '.' | '-' | '_' | '?' | '=' | '&' | '%' | '#' | '~' | '+')
    });
    if !safe_chars {
        return Err((
            "UNSAFE_URL_CHARACTERS".to_string(),
            "Shopee URL contains disallowed characters".to_string(),
        ));
    }

    let without_scheme = &trimmed["https://".len()..];
    let host_end = without_scheme
        .find(|c| matches!(c, '/' | '?' | '#'))
        .unwrap_or(without_scheme.len());
    let host = without_scheme[..host_end].to_ascii_lowercase();

    if !ALLOWED_SHOPEE_HOSTS.contains(&host.as_str()) {
        return Err((
            "UNALLOWED_SHOPEE_HOST".to_string(),
            format!(
                "Host '{}' is not in the allowed Shopee domain list",
                host
            ),
        ));
    }

    Ok(trimmed.to_string())
}

pub fn validate_request(req: &IpcRequest) -> Result<(), (String, String)> {
    if req.protocol_version != PROTOCOL_VERSION {
        return Err((
            "UNSUPPORTED_PROTOCOL_VERSION".to_string(),
            format!(
                "Unsupported protocol_version={}; expected {}",
                req.protocol_version, PROTOCOL_VERSION
            ),
        ));
    }

    if req.request_id.trim().is_empty() || req.request_id.len() > 64 {
        return Err((
            "INVALID_REQUEST_ID".to_string(),
            "request_id must be a non-empty string up to 64 chars".to_string(),
        ));
    }

    if req.session_id.trim().is_empty() || req.session_id.len() > 64 {
        return Err((
            "INVALID_SESSION_ID".to_string(),
            "session_id must be a non-empty string up to 64 chars".to_string(),
        ));
    }

    if !ALLOWLISTED_ACTIONS.contains(&req.action.as_str()) {
        return Err((
            "UNKNOWN_OR_FORBIDDEN_ACTION".to_string(),
            format!(
                "Action '{}' is not allowlisted by rust-executor and was rejected",
                req.action
            ),
        ));
    }

    let valid_serial = !req.device_serial.is_empty()
        && req.device_serial.len() <= 64
        && req
            .device_serial
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'));

    if !valid_serial {
        return Err((
            "INVALID_DEVICE_SERIAL".to_string(),
            "device_serial contains disallowed characters or invalid length".to_string(),
        ));
    }

    if req.action == "open_shopee_url" {
        let url = req.shopee_url.as_deref().unwrap_or("");
        validate_shopee_url(url)?;
    }

    if req.action == "dispatch_user_approved_action" && !req.user_triggered {
        return Err((
            "REQUIRES_EXPLICIT_USER_TRIGGER".to_string(),
            "dispatch_user_approved_action requires user_triggered=true".to_string(),
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_req(action: &str) -> IpcRequest {
        IpcRequest {
            protocol_version: 1,
            request_id: "req-0001".to_string(),
            session_id: "session-0001".to_string(),
            action: action.to_string(),
            device_serial: "R5CW40ABC12".to_string(),
            user_triggered: false,
            shopee_url: None,
            tap_x: None,
            tap_y: None,
        }
    }

    #[test]
    fn rejects_unknown_or_forbidden_actions() {
        assert!(validate_request(&sample_req("shell_exec")).is_err());
        assert!(validate_request(&sample_req("bypass_captcha")).is_err());
        assert!(validate_request(&sample_req("auto_pay")).is_err());
    }

    #[test]
    fn validates_shopee_url_strictly() {
        assert!(validate_shopee_url("https://shopee.co.id/product/12345/67890").is_ok());
        assert!(validate_shopee_url("https://s.shopee.co.id/abcDEF12").is_ok());
        assert!(validate_shopee_url("https://evil.example/shopee.co.id").is_err());
        assert!(validate_shopee_url("https://shopee.co.id/item;rm -rf /").is_err());
        assert!(validate_shopee_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn requires_user_trigger_for_dispatch() {
        let mut req = sample_req("dispatch_user_approved_action");
        assert!(validate_request(&req).is_err());
        req.user_triggered = true;
        assert!(validate_request(&req).is_ok());
    }
}
