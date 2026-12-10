mod adb;
mod ipc;
mod metrics;
mod validation;

use std::env;

fn main() {
    let bind_addr =
        env::var("SFA_IPC_ADDR").unwrap_or_else(|_| "127.0.0.1:47891".to_string());
    let adb_path = env::var("SFA_ADB_PATH").unwrap_or_else(|_| "adb".to_string());
    // When set (the Python GUI always sets a random one), every request must
    // carry the same auth_token, so other local programs cannot inject taps.
    let token = env::var("SFA_IPC_TOKEN").ok().filter(|t| !t.is_empty());

    if let Err(err) = ipc::run_localhost_server(&bind_addr, &adb_path, token) {
        eprintln!("rust-executor fatal error: {}", err);
        std::process::exit(1);
    }
}
