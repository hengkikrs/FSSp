use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

/// Maximum time a single command inside the persistent shell may take.
const SHELL_COMMAND_TIMEOUT: Duration = Duration::from_millis(4000);

#[derive(Debug, Clone)]
pub struct AdbDeviceStatus {
    pub connected: bool,
    pub state: String,
    pub model: Option<String>,
}

/// One long-lived `adb -s <serial> shell` process per device.
///
/// Spawning `adb.exe` for every tap costs ~20-60 ms on Windows (process start +
/// adb server handshake). Keeping the shell open means a tap only pays for the
/// on-device `input` command itself. Every command is followed by a unique
/// marker so we know exactly when it finished and with which exit code.
struct PersistentShell {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    seq: u64,
}

impl PersistentShell {
    fn spawn(adb_path: &str, serial: &str) -> Result<Self, String> {
        let mut child = Command::new(adb_path)
            .args(["-s", serial, "shell"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to start persistent adb shell: {}", e))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "adb shell stdin unavailable".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "adb shell stdout unavailable".to_string())?;

        let (tx, rx) = mpsc::channel::<String>();
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(l) => {
                        if tx.send(l).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(Self {
            child,
            stdin,
            lines: rx,
            seq: 0,
        })
    }

    fn run(&mut self, cmd: &str, timeout: Duration) -> Result<(i32, String), String> {
        self.seq += 1;
        let marker = format!("__SFA_DONE_{}__", self.seq);
        let script = format!("{} ; echo \"{} $?\"\n", cmd, marker);
        self.stdin
            .write_all(script.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("Persistent adb shell write failed: {}", e))?;

        let deadline = Instant::now() + timeout;
        let mut output = String::new();
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(format!("adb shell command timed out: {}", cmd));
            }
            match self.lines.recv_timeout(remaining) {
                Ok(line) => {
                    let line = line.trim_end_matches('\r');
                    if let Some(idx) = line.find(&marker) {
                        // A PTY may echo the command itself (with a literal `$?`);
                        // only a numeric exit code marks real completion.
                        let rest = line[idx + marker.len()..].trim();
                        if let Ok(code) = rest.parse::<i32>() {
                            return Ok((code, output));
                        }
                        continue;
                    }
                    if !output.is_empty() {
                        output.push('\n');
                    }
                    output.push_str(line);
                }
                Err(RecvTimeoutError::Timeout) => {
                    return Err(format!("adb shell command timed out: {}", cmd));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    return Err("Persistent adb shell closed (device disconnected?)".to_string());
                }
            }
        }
    }
}

impl Drop for PersistentShell {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct AdbBridge {
    adb_path: String,
    shells: Mutex<HashMap<String, PersistentShell>>,
}

impl AdbBridge {
    pub fn new(adb_path: impl Into<String>) -> Self {
        Self {
            adb_path: adb_path.into(),
            shells: Mutex::new(HashMap::new()),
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
        let (_, android_ver) = self.shell(serial, "getprop ro.build.version.release")?;
        Ok(format!(
            "model={} android={} state={}",
            status.model.unwrap_or_else(|| "unknown".to_string()),
            android_ver.trim(),
            status.state
        ))
    }

    /// Runs one command in the device's persistent shell, (re)spawning the
    /// shell when needed. A failed or timed-out shell is discarded and retried
    /// once with a fresh process.
    pub fn shell(&self, serial: &str, cmd: &str) -> Result<(i32, String), String> {
        let mut shells = self.shells.lock().unwrap_or_else(|e| e.into_inner());
        let mut last_err = String::new();
        for _ in 0..2 {
            if !shells.contains_key(serial) {
                let sh = PersistentShell::spawn(&self.adb_path, serial)?;
                shells.insert(serial.to_string(), sh);
            }
            let sh = shells.get_mut(serial).expect("shell just inserted");
            match sh.run(cmd, SHELL_COMMAND_TIMEOUT) {
                Ok(res) => return Ok(res),
                Err(err) => {
                    shells.remove(serial);
                    last_err = err;
                }
            }
        }
        Err(last_err)
    }

    /// Opens a validated HTTPS Shopee URL on the device via an Android VIEW
    /// intent. The URL has already been validated to contain no quotes or
    /// shell metacharacters and is wrapped in single quotes for the device sh.
    pub fn open_shopee_url(&self, serial: &str, validated_url: &str) -> Result<String, String> {
        let cmd = format!(
            "am start -a android.intent.action.VIEW -d '{}'",
            validated_url
        );
        let (code, out) = self.shell(serial, &cmd)?;
        if code != 0 || out.contains("Error:") {
            return Err(format!("am start failed (code={}): {}", code, out.trim()));
        }
        Ok(format!("Opened Shopee URL on device {}.", serial))
    }

    /// Dispatches a single tap through the persistent shell. The device was
    /// verified once when the session was validated, so no `adb devices`
    /// round-trip is paid here; a disconnected device fails the shell instead.
    pub fn dispatch_tap(
        &self,
        serial: &str,
        tap_x: Option<u32>,
        tap_y: Option<u32>,
    ) -> Result<String, String> {
        let (Some(x), Some(y)) = (tap_x, tap_y) else {
            let status = self.check_device(serial)?;
            if !status.connected {
                return Err(format!("ADB device state is '{}'", status.state));
            }
            return Ok("Device verified ready; no screen coordinates supplied.".to_string());
        };
        let (code, out) = self.shell(serial, &format!("input tap {} {}", x, y))?;
        if code != 0 {
            return Err(format!("input tap failed (code={}): {}", code, out.trim()));
        }
        Ok(format!("Tap ({}, {}) dispatched.", x, y))
    }

    pub fn press_back(&self, serial: &str) -> Result<String, String> {
        let (code, out) = self.shell(serial, "input keyevent 4")?;
        if code != 0 {
            return Err(format!("input keyevent failed (code={}): {}", code, out.trim()));
        }
        Ok("BACK key dispatched.".to_string())
    }
}
