// Prevents an additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chrome/Edge native messaging bridge: keep stdin/stdout for framed JSON and never open a window.
    if std::env::args().skip(1).any(|arg| arg == "--native-bridge") {
        std::process::exit(ionity_fusion_lib::run_native_bridge());
    }
    ionity_fusion_lib::run()
}
