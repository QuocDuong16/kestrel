#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(exit_code) = kestrel_lib::try_run_cli_worker() {
        std::process::exit(exit_code);
    }
    kestrel_lib::run();
}
