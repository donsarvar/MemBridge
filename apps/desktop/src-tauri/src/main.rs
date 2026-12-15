#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--mcp-serve" || a == "serve") {
        if let Err(err) = membridge_desktop_lib::mcp_server::run_stdio_mcp_server() {
            eprintln!("[membridge] Fatal MCP server error: {err}");
            std::process::exit(1);
        }
        return;
    }

    membridge_desktop_lib::run()
}
