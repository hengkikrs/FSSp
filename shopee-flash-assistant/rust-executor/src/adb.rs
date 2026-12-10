use std::process::Command;

#[derive(Debug, Clone)]
pub struct AdbDeviceStatus {
    pub connected: bool,
    pub state: String,
    pub model: Option<String>,
}

pub struct AdbBridge {
    adb_path: String,
}

impl AdbBridge {
    pub fn new(adb_path: impl Into<String>) -> Self {
        Self {
            adb_path: adb_path.into(),
        }
    }

    pub fn check_device(&self, serial: &str) -> Result<AdbDeviceStatus, String> {
        let output = Command::new(&self.adb_path)
            .args(["devices", "-l"])
            .output()
            .map_err(|e| format!("Failed to execute ADB binary '{}': {}", self.adb_path, e))?;

        if !output.status.success() {
            return Err(format!("adb devices exited with status {}", output.status));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines().skip(1) {
            let mut parts = line.split_whitespace();
            let Some(found_serial) = parts.next() else {
                continue;
            };
            let Some(found_state) = parts.next() else {
                continue;
            };
            if found_serial == serial {
                let model = parts
                    .find(|tok| tok.starts_with("model:"))
                    .map(|tok| tok.trim_start_matches("model:").to_string());
                return Ok(AdbDeviceStatus {
                    connected: found_state == "device",
                    state: found_state.to_string(),
                    model,
                });
            }
        }

        Ok(AdbDeviceStatus {
            connected: false,
            state: "disconnected".to_string(),
            model: None,
        })
    }

    pub fn get_device_info(&self, serial: &str) -> Result<String, String> {
        let status = self.check_device(serial)?;
        if !status.connected {
            return Err(format!("Device is not authorized (state={})", status.state));
        }

        let prop_out = Command::new(&self.adb_path)
            .args(["-s", serial, "shell", "getprop", "ro.build.version.release"])
            .output()
            .map_err(|e| format!("Failed to query Android version: {}", e))?;

        let android_ver = String::from_utf8_lossy(&prop_out.stdout)
            .trim()
            .to_string();

        Ok(format!(
            "model={} android={} state={}",
            status.model.unwrap_or_else(|| "unknown".to_string()),
            android_ver,
            status.state
        ))
    }

    /// Opens a validated HTTPS Shopee product URL on the Android device via
    /// Android VIEW intent. The URL has already been validated to contain no
    /// single quotes or shell metacharacters, and is wrapped in single quotes
    /// for Android's sh argument parser.
    pub fn open_shopee_url(&self, serial: &str, validated_url: &str) -> Result<String, String> {
        let status = self.check_device(serial)?;
        if !status.connected {
            return Err(format!(
                "Refused opening URL: ADB device state is '{}'",
                status.state
            ));
        }

        let quoted_url = format!("'{}'", validated_url);
        let output = Command::new(&self.adb_path)
            .args([
                "-s",
                serial,
                "shell",
                "am",
                "start",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                &quoted_url,
            ])
            .output()
            .map_err(|e| format!("ADB intent launch failed: {}", e))?;

        if !output.status.success() {
            return Err(format!(
                "ADB am start returned non-zero status: {}",
                output.status
            ));
        }

        Ok(format!(
            "Opened Shopee URL on device {}; verify screen in scrcpy window.",
            serial
        ))
    }

    /// Dispatches a single, narrowly scoped, user-approved local tap only after
    /// verifying the device is authorized. Never bypasses CAPTCHA/queues or
    /// confirms payment/order placement.
    pub fn dispatch_approved_tap(
        &self,
        serial: &str,
        tap_x: Option<u32>,
        tap_y: Option<u32>,
    ) -> Result<String, String> {
        let status = self.check_device(serial)?;
        if !status.connected {
            return Err(format!(
                "Refused dispatch: ADB device state is '{}'",
                status.state
            ));
        }

        if let (Some(x), Some(y)) = (tap_x, tap_y) {
            let x_str = x.to_string();
            let y_str = y.to_string();
            let output = Command::new(&self.adb_path)
                .args(["-s", serial, "shell", "input", "tap", &x_str, &y_str])
                .output()
                .map_err(|e| format!("ADB tap dispatch failed: {}", e))?;

            if !output.status.success() {
                return Err(format!(
                    "ADB tap returned non-zero status: {}",
                    output.status
                ));
            }
            Ok(format!(
                "Local tap ({}, {}) dispatched via ADB; review Shopee in scrcpy.",
                x, y
            ))
        } else {
            Ok(
                "Device verified ready; no screen coordinates supplied. Confirm directly in scrcpy/phone."
                    .to_string(),
            )
        }
    }
}
