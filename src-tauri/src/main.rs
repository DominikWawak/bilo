// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // `Bilo mcp` runs the stdio MCP server an agent spawns. It never builds a
  // window or starts Tauri; it relays to the running app (design AD-1).
  if std::env::args().nth(1).as_deref() == Some("mcp") {
    app_lib::mcp::serve();
    return;
  }
  app_lib::run();
}
