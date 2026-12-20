// Prevents an additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chrome/Edge/Crbug native messaging bridge: keep stdin/stdout for framed JSON and never open a
    // window. Chrome launches the host with the calling extension origin as the first argument
    // (chrome-extension://<id>/), so detect that as well as the explicit --native-bridge flag.
    if std::env::args().skip(1).any(|arg| {
        arg == "--native-bridge"
            || arg.starts_with("chrome-extension://")
            || arg.starts_with("moz-extension://")
            || arg.starts_with("extension://")
    }) {
        std::process::exit(ionity_fusion_lib::run_native_bridge());
    }
    ionity_fusion_lib::run()
}
