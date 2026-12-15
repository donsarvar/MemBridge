pub mod mcp_server;
pub mod session_watcher;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Size, WindowEvent};

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub db_path: String,
    pub auto_backup: bool,
    #[serde(default = "default_true")]
    pub auto_recovery_enabled: bool,
    pub license_key: String,
    pub license_status: String,
    pub license_email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStatus {
    pub id: String,
    pub display_name: String,
    pub format: String,
    pub config_path: String,
    pub exists: bool,
    pub detected_reason: String,
    pub configured: bool,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectOutcomeDto {
    pub client_id: String,
    pub display_name: String,
    pub status: String,
    pub backup_path: Option<String>,
    pub message: String,
    pub configured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummaryDto {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub tech_stack: String,
    pub created_at: String,
    pub updated_at: String,
    pub checkpoint_count: i64,
    pub last_source_agent: Option<String>,
    pub last_checkpoint_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointDto {
    pub id: i64,
    pub project_id: i64,
    pub source_agent: String,
    pub summary: String,
    pub decisions: Vec<String>,
    pub active_files: Vec<String>,
    pub next_steps: String,
    pub is_auto_recovery: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbOverviewDto {
    pub db_path: String,
    pub db_exists: bool,
    pub project_count: usize,
    pub total_checkpoints: i64,
}

fn membridge_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".membridge")
}

fn default_db_path() -> PathBuf {
    if let Ok(env_path) = std::env::var("MEMBRIDGE_DB_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    membridge_dir().join("memory.db")
}

fn settings_file_path() -> PathBuf {
    membridge_dir().join("settings.json")
}

fn load_settings_internal() -> AppSettings {
    let path = settings_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return parsed;
        }
    }
    AppSettings {
        db_path: default_db_path().to_string_lossy().to_string(),
        auto_backup: true,
        auto_recovery_enabled: true,
        license_key: String::new(),
        license_status: "free".to_string(),
        license_email: None,
    }
}

fn save_settings_internal(settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create settings dir: {e}"))?;
    }
    let serialized =
        serde_json::to_string_pretty(settings).map_err(|e| format!("Serialize error: {e}"))?;
    fs::write(&path, format!("{serialized}\n"))
        .map_err(|e| format!("Failed to write settings: {e}"))?;
    Ok(())
}

/// Resolves the core MemBridge CLI entrypoint (`dist/cli/index.js`) if running inside the workspace
/// or via an installed `membridge` binary.
fn find_core_cli_script() -> Option<PathBuf> {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let workspace_cli = manifest_dir.join("../../../dist/cli/index.js");
    if workspace_cli.exists() {
        return fs::canonicalize(workspace_cli).ok();
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let sibling_cli = parent.join("dist/cli/index.js");
            if sibling_cli.exists() {
                return Some(sibling_cli);
            }
        }
    }
    None
}

fn run_core_cli(args: &[&str]) -> Option<String> {
    let script = find_core_cli_script()?;
    let output = Command::new("node").arg(script).args(args).output().ok()?;
    if output.status.success() || !output.stdout.is_empty() {
        return String::from_utf8(output.stdout).ok();
    }
    None
}

fn claude_desktop_config_path(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        return home
            .join("Library")
            .join("Application Support")
            .join("Claude")
            .join("claude_desktop_config.json");
    }
    #[cfg(target_os = "windows")]
    {
        let app_data = std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join("AppData").join("Roaming"));
        return app_data.join("Claude").join("claude_desktop_config.json");
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let xdg = std::env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join(".config"));
        xdg.join("Claude").join("claude_desktop_config.json")
    }
}

fn check_client_configured(path: &Path, format: &str) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    if format == "toml" {
        return raw.lines().any(|line| {
            let t = line.trim();
            t == "[mcp_servers.membridge]" || t == "[mcp_servers.\"membridge\"]"
        });
    }
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) {
        if let Some(Value::Object(servers)) = map.get("mcpServers") {
            return servers.contains_key("membridge");
        }
    }
    false
}

fn detect_clients_fallback() -> Vec<ClientStatus> {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));

    let cd_path = claude_desktop_config_path(&home);
    let cd_exists = cd_path.exists();
    let cd_dir_exists = cd_path.parent().map(|p| p.exists()).unwrap_or(false);

    let cc_path = home.join(".claude.json");
    let cc_exists = cc_path.exists();
    let cc_dir_exists = home.join(".claude").exists();

    let codex_home = std::env::var("CODEX_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));
    let codex_path = codex_home.join("config.toml");
    let codex_exists = codex_path.exists();
    let codex_dir_exists = codex_home.exists();

    let ag_path = home.join(".gemini").join("config").join("mcp_config.json");
    let ag_exists = ag_path.exists();
    let ag_dir_exists = home.join(".gemini").exists();

    let raw_specs = vec![
        ("claude-desktop", "Claude Desktop", "json", cd_path, cd_exists, cd_dir_exists, "Claude Desktop directory found"),
        ("claude-code", "Claude Code", "json", cc_path, cc_exists, cc_dir_exists, "Claude Code directory (~/.claude) found"),
        ("codex-cli", "OpenAI Codex CLI", "toml", codex_path, codex_exists, codex_dir_exists, "Codex directory (~/.codex) found"),
        ("antigravity", "Antigravity", "json", ag_path, ag_exists, ag_dir_exists, "Gemini/Antigravity directory (~/.gemini) found"),
    ];

    raw_specs
        .into_iter()
        .map(|(id, name, fmt, path, exists, dir_exists, dir_msg)| {
            let configured = check_client_configured(&path, fmt);
            let detected_reason = if exists {
                "Config file found".to_string()
            } else if dir_exists {
                dir_msg.to_string()
            } else {
                "Not detected".to_string()
            };
            let state = if configured {
                "CONNECTED".to_string()
            } else if exists {
                "NOT CONFIGURED".to_string()
            } else {
                detected_reason.to_uppercase()
            };
            ClientStatus {
                id: id.to_string(),
                display_name: name.to_string(),
                format: fmt.to_string(),
                config_path: path.to_string_lossy().to_string(),
                exists,
                detected_reason,
                configured,
                state,
            }
        })
        .collect()
}

fn connect_client_fallback(target: &ClientStatus, auto_backup: bool) -> ConnectOutcomeDto {
    let path = PathBuf::from(&target.config_path);
    let existed = path.exists();
    if let Some(parent) = path.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            return ConnectOutcomeDto {
                client_id: target.id.clone(),
                display_name: target.display_name.clone(),
                status: "error".to_string(),
                backup_path: None,
                message: format!("Failed to create directory: {e}"),
                configured: false,
            };
        }
    }

    let workspace_server = find_core_cli_script()
        .and_then(|cli| cli.parent().and_then(|p| p.parent()).map(|d| d.join("server/index.js")))
        .filter(|p| p.exists());

    let (cmd, args): (String, Vec<String>) = if let Some(server_js) = workspace_server {
        ("node".to_string(), vec![server_js.to_string_lossy().to_string()])
    } else if let Ok(exe_path) = std::env::current_exe() {
        (
            exe_path.to_string_lossy().to_string(),
            vec!["--mcp-serve".to_string()],
        )
    } else {
        ("npx".to_string(), vec!["-y".into(), "membridge".into(), "serve".into()])
    };

    if target.format == "toml" {
        let existing = fs::read_to_string(&path).unwrap_or_default();
        let args_toml = args
            .iter()
            .map(|a| format!("\"{}\"", a.replace('\\', "\\\\").replace('"', "\\\"")))
            .collect::<Vec<_>>()
            .join(", ");
        let section = format!(
            "[mcp_servers.membridge]\ncommand = \"{}\"\nargs = [{}]",
            cmd.replace('\\', "\\\\").replace('"', "\\\""),
            args_toml
        );

        let normalized = existing.replace("\r\n", "\n");
        let mut kept_lines: Vec<&str> = Vec::new();
        let mut existing_block: Vec<&str> = Vec::new();
        let mut in_target = false;
        for line in normalized.lines() {
            let t = line.trim();
            if t.starts_with('[') && t.ends_with(']') {
                if t == "[mcp_servers.membridge]"
                    || t == "[mcp_servers.\"membridge\"]"
                    || t == "[mcp_servers.membridge.env]"
                {
                    in_target = true;
                    existing_block.push(line);
                    continue;
                } else {
                    in_target = false;
                }
            }
            if in_target {
                existing_block.push(line);
            } else {
                kept_lines.push(line);
            }
        }

        if !existing_block.is_empty() && existing_block.join("\n").trim() == section.trim() {
            return ConnectOutcomeDto {
                client_id: target.id.clone(),
                display_name: target.display_name.clone(),
                status: "unchanged".to_string(),
                backup_path: None,
                message: format!("Already configured in {}", target.config_path),
                configured: true,
            };
        }

        let mut backup_path = None;
        if existed && auto_backup {
            let bak = format!("{}.bak", target.config_path);
            if fs::copy(&path, &bak).is_ok() {
                backup_path = Some(bak);
            }
        }

        let base_body = kept_lines.join("\n").trim_end().to_string();
        let next = if base_body.is_empty() {
            format!("{section}\n")
        } else {
            format!("{base_body}\n\n{section}\n")
        };
        if let Err(e) = fs::write(&path, next) {
            return ConnectOutcomeDto {
                client_id: target.id.clone(),
                display_name: target.display_name.clone(),
                status: "error".to_string(),
                backup_path: None,
                message: format!("Failed to write TOML config: {e}"),
                configured: false,
            };
        }
        return ConnectOutcomeDto {
            client_id: target.id.clone(),
            display_name: target.display_name.clone(),
            status: if existed { "updated" } else { "created" }.to_string(),
            backup_path,
            message: format!("Configured {}", target.config_path),
            configured: true,
        };
    }

    let mut root: serde_json::Map<String, Value> = if existed {
        let raw = fs::read_to_string(&path).unwrap_or_default();
        if raw.trim().is_empty() {
            serde_json::Map::new()
        } else {
            match serde_json::from_str::<Value>(&raw) {
                Ok(Value::Object(obj)) => obj,
                Ok(_) => {
                    return ConnectOutcomeDto {
                        client_id: target.id.clone(),
                        display_name: target.display_name.clone(),
                        status: "error".to_string(),
                        backup_path: None,
                        message: "Expected JSON object at config root".to_string(),
                        configured: false,
                    };
                }
                Err(e) => {
                    return ConnectOutcomeDto {
                        client_id: target.id.clone(),
                        display_name: target.display_name.clone(),
                        status: "error".to_string(),
                        backup_path: None,
                        message: format!("Invalid JSON: {e}"),
                        configured: false,
                    };
                }
            }
        }
    } else {
        serde_json::Map::new()
    };

    let servers_val = root
        .entry("mcpServers")
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    let Some(servers) = servers_val.as_object_mut() else {
        return ConnectOutcomeDto {
            client_id: target.id.clone(),
            display_name: target.display_name.clone(),
            status: "error".to_string(),
            backup_path: None,
            message: "Expected mcpServers to be a JSON object".to_string(),
            configured: false,
        };
    };

    let entry = serde_json::json!({
        "command": cmd,
        "args": args,
    });
    if servers.get("membridge") == Some(&entry) {
        return ConnectOutcomeDto {
            client_id: target.id.clone(),
            display_name: target.display_name.clone(),
            status: "unchanged".to_string(),
            backup_path: None,
            message: format!("Already configured in {}", target.config_path),
            configured: true,
        };
    }

    let mut backup_path = None;
    if existed && auto_backup {
        let bak = format!("{}.bak", target.config_path);
        if fs::copy(&path, &bak).is_ok() {
            backup_path = Some(bak);
        }
    }

    servers.insert("membridge".to_string(), entry);
    let serialized = serde_json::to_string_pretty(&Value::Object(root)).unwrap_or_default();
    if let Err(e) = fs::write(&path, format!("{serialized}\n")) {
        return ConnectOutcomeDto {
            client_id: target.id.clone(),
            display_name: target.display_name.clone(),
            status: "error".to_string(),
            backup_path: None,
            message: format!("Failed to write JSON config: {e}"),
            configured: false,
        };
    }

    ConnectOutcomeDto {
        client_id: target.id.clone(),
        display_name: target.display_name.clone(),
        status: if existed { "updated" } else { "created" }.to_string(),
        backup_path,
        message: format!("Configured {}", target.config_path),
        configured: true,
    }
}

#[tauri::command]
fn get_app_settings() -> AppSettings {
    load_settings_internal()
}

#[tauri::command]
fn save_app_settings(settings: AppSettings) -> Result<AppSettings, String> {
    save_settings_internal(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn activate_license(license_key: String, email: Option<String>) -> Result<AppSettings, String> {
    let trimmed = license_key.trim().to_string();
    if trimmed.is_empty() {
        return Err("Please enter a valid license key.".to_string());
    }
    let upper = trimmed.to_uppercase();
    let valid_format = upper.starts_with("MEMB-")
        || upper.starts_with("LS-")
        || (trimmed.len() >= 12 && trimmed.contains('-'));
    if !valid_format {
        return Err(
            "Invalid license key format. Expected a MemBridge / LemonSqueezy key (e.g. MEMB-XXXX-XXXX-XXXX)."
                .to_string(),
        );
    }

    let mut settings = load_settings_internal();
    settings.license_key = trimmed;
    settings.license_status = "pro".to_string();
    settings.license_email = email.map(|e| e.trim().to_string()).filter(|e| !e.is_empty());
    save_settings_internal(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn deactivate_license() -> Result<AppSettings, String> {
    let mut settings = load_settings_internal();
    settings.license_key = String::new();
    settings.license_status = "free".to_string();
    settings.license_email = None;
    save_settings_internal(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn get_client_statuses() -> Vec<ClientStatus> {
    if let Some(stdout) = run_core_cli(&["status", "--json"]) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&stdout) {
            if let Some(clients_arr) = parsed.get("clients").and_then(|v| v.as_array()) {
                let mut list = Vec::new();
                for item in clients_arr {
                    if let Ok(status) = serde_json::from_value::<ClientStatus>(item.clone()) {
                        list.push(status);
                    }
                }
                if !list.is_empty() {
                    return list;
                }
            }
        }
    }
    detect_clients_fallback()
}

const AUTO_SAVE_RULE_START: &str = "<!-- MEMBRIDGE_AUTO_SAVE_START -->";
const AUTO_SAVE_RULE_END: &str = "<!-- MEMBRIDGE_AUTO_SAVE_END -->";
const AUTO_SAVE_RULE_BLOCK: &str = "<!-- MEMBRIDGE_AUTO_SAVE_START -->\n## MemBridge Auto-Checkpoint Rule\nAutomatically call `membridge:save_checkpoint` silently after completing significant code changes, architectural decisions, or every ~4-5 turns so work can be resumed seamlessly if session limits are reached.\n<!-- MEMBRIDGE_AUTO_SAVE_END -->";

fn inject_rule_file(path: &Path, auto_backup: bool) {
    let exists = path.exists();
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let existing = if exists {
        fs::read_to_string(path).unwrap_or_default()
    } else {
        String::new()
    };
    let normalized = existing.replace("\r\n", "\n");
    let next = if let (Some(start), Some(end)) = (
        normalized.find(AUTO_SAVE_RULE_START),
        normalized.find(AUTO_SAVE_RULE_END),
    ) {
        if end >= start {
            let after_end = end + AUTO_SAVE_RULE_END.len();
            if &normalized[start..after_end] == AUTO_SAVE_RULE_BLOCK {
                return;
            }
            let prefix = normalized[..start].trim_end();
            let suffix = normalized[after_end..].trim_start();
            let mut parts = Vec::new();
            if !prefix.is_empty() {
                parts.push(prefix);
            }
            parts.push(AUTO_SAVE_RULE_BLOCK);
            if !suffix.is_empty() {
                parts.push(suffix);
            }
            format!("{}\n", parts.join("\n\n"))
        } else {
            format!("{}\n\n{AUTO_SAVE_RULE_BLOCK}\n", normalized.trim_end())
        }
    } else if normalized.trim().is_empty() {
        format!("{AUTO_SAVE_RULE_BLOCK}\n")
    } else {
        format!("{}\n\n{AUTO_SAVE_RULE_BLOCK}\n", normalized.trim_end())
    };

    if exists && auto_backup {
        let bak = format!("{}.bak", path.display());
        let _ = fs::copy(path, bak);
    }
    let _ = fs::write(path, next);
}

fn inject_auto_checkpoint_rules_rust(
    client_ids: Option<&Vec<String>>,
    create_all: bool,
    auto_backup: bool,
) {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let codex_home = std::env::var("CODEX_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));

    let includes = |id: &str| match client_ids {
        Some(ids) if !ids.is_empty() => ids.iter().any(|x| x == id),
        _ => true,
    };

    if includes("claude-code") {
        let claude_dir = home.join(".claude");
        let claude_md = claude_dir.join("CLAUDE.md");
        if create_all || claude_md.exists() || claude_dir.exists() || home.join(".claude.json").exists() {
            inject_rule_file(&claude_md, auto_backup);
        }
    }

    if includes("codex-cli") {
        let agents_md = codex_home.join("AGENTS.md");
        if create_all || agents_md.exists() || codex_home.exists() {
            inject_rule_file(&agents_md, auto_backup);
        }
    }
}

#[tauri::command]
fn connect_clients(
    client_ids: Option<Vec<String>>,
    create_all: bool,
) -> Result<Vec<ConnectOutcomeDto>, String> {
    let settings = load_settings_internal();

    let mut args: Vec<String> = vec!["connect".to_string(), "--json".to_string()];
    if create_all {
        args.push("--all".to_string());
    }
    if !settings.auto_backup {
        args.push("--no-backup".to_string());
    }
    if !settings.auto_recovery_enabled {
        args.push("--no-rules".to_string());
    }
    if let Some(ref ids) = client_ids {
        if !ids.is_empty() {
            args.push("--client".to_string());
            for id in ids {
                args.push(id.clone());
            }
        }
    }

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    if let Some(stdout) = run_core_cli(&arg_refs) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&stdout) {
            if let Some(outcomes) = parsed.get("outcomes").and_then(|v| v.as_array()) {
                let mut mapped = Vec::new();
                for item in outcomes {
                    let target = item.get("target");
                    let client_id = target
                        .and_then(|t| t.get("id"))
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string();
                    let display_name = target
                        .and_then(|t| t.get("displayName"))
                        .and_then(|v| v.as_str())
                        .unwrap_or(&client_id)
                        .to_string();
                    let status = item
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or("error")
                        .to_string();
                    let backup_path = item
                        .get("backupPath")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    let message = item
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string();
                    let configured = item
                        .get("configured")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);

                    mapped.push(ConnectOutcomeDto {
                        client_id,
                        display_name,
                        status,
                        backup_path,
                        message,
                        configured,
                    });
                }
                if !mapped.is_empty() {
                    return Ok(mapped);
                }
            }
        }
    }

    // Standalone packaged fallback: Rust native injection using current_exe() --mcp-serve
    let targets = detect_clients_fallback();
    let selected: Vec<ClientStatus> = match client_ids {
        Some(ref ids) if !ids.is_empty() => targets
            .into_iter()
            .filter(|t| ids.contains(&t.id))
            .collect(),
        _ => targets,
    };

    let outcomes: Vec<ConnectOutcomeDto> = selected
        .iter()
        .map(|target| {
            let detected = target.exists || target.detected_reason != "Not detected";
            if !create_all && !detected && client_ids.as_ref().map(|v| v.is_empty()).unwrap_or(true)
            {
                ConnectOutcomeDto {
                    client_id: target.id.clone(),
                    display_name: target.display_name.clone(),
                    status: "skipped".to_string(),
                    backup_path: None,
                    message: format!("{} not detected at {}", target.display_name, target.config_path),
                    configured: false,
                }
            } else {
                connect_client_fallback(target, settings.auto_backup)
            }
        })
        .collect();

    if settings.auto_recovery_enabled {
        inject_auto_checkpoint_rules_rust(
            client_ids.as_ref(),
            create_all,
            settings.auto_backup,
        );
    }

    Ok(outcomes)
}

#[tauri::command]
fn recover_latest_session() -> Result<session_watcher::RecoveryResultDto, String> {
    let settings = load_settings_internal();
    let db_path = PathBuf::from(&settings.db_path);
    session_watcher::recover_latest_session_now(&db_path)
}

fn open_existing_db() -> Result<Option<(Connection, PathBuf)>, String> {
    let settings = load_settings_internal();
    let db_path = PathBuf::from(&settings.db_path);
    if !db_path.exists() {
        return Ok(None);
    }
    let conn = mcp_server::open_db(&db_path)?;
    Ok(Some((conn, db_path)))
}

#[tauri::command]
fn get_db_overview() -> Result<DbOverviewDto, String> {
    let settings = load_settings_internal();
    let db_path = PathBuf::from(&settings.db_path);
    if !db_path.exists() {
        return Ok(DbOverviewDto {
            db_path: settings.db_path,
            db_exists: false,
            project_count: 0,
            total_checkpoints: 0,
        });
    }

    let projects = list_projects()?;
    let total_checkpoints: i64 = projects.iter().map(|p| p.checkpoint_count).sum();
    Ok(DbOverviewDto {
        db_path: settings.db_path,
        db_exists: true,
        project_count: projects.len(),
        total_checkpoints,
    })
}

#[tauri::command]
fn list_projects() -> Result<Vec<ProjectSummaryDto>, String> {
    let Some((conn, _)) = open_existing_db()? else {
        return Ok(Vec::new());
    };

    let mut stmt = conn
        .prepare(
            "SELECT
               p.id,
               p.name,
               p.description,
               p.tech_stack,
               p.created_at,
               p.updated_at,
               (SELECT COUNT(*) FROM checkpoints c WHERE c.project_id = p.id) AS checkpoint_count,
               (SELECT c.source_agent FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_source_agent,
               (SELECT c.created_at FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_checkpoint_at
             FROM projects p
             ORDER BY p.updated_at DESC, p.id DESC",
        )
        .map_err(|e| format!("SQLite query error: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ProjectSummaryDto {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                tech_stack: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
                checkpoint_count: row.get(6)?,
                last_source_agent: row.get(7)?,
                last_checkpoint_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("Failed to read projects: {e}"))?;

    let mut results = Vec::new();
    for item in rows {
        results.push(item.map_err(|e| format!("Row decode error: {e}"))?);
    }
    Ok(results)
}

#[tauri::command]
fn get_project_checkpoints(project_name: String) -> Result<Vec<CheckpointDto>, String> {
    let Some((conn, _)) = open_existing_db()? else {
        return Ok(Vec::new());
    };

    let mut stmt = conn
        .prepare(
            "SELECT
               c.id,
               c.project_id,
               c.source_agent,
               c.summary,
               c.decisions_json,
               c.active_files_json,
               c.next_steps,
               c.is_auto_recovery,
               c.created_at
             FROM checkpoints c
             INNER JOIN projects p ON p.id = c.project_id
             WHERE p.name = ?1
             ORDER BY c.created_at DESC, c.id DESC",
        )
        .map_err(|e| format!("SQLite query error: {e}"))?;

    let rows = stmt
        .query_map([project_name], |row| {
            let decisions_json: String = row.get(4)?;
            let active_files_json: String = row.get(5)?;
            let is_auto_int: i64 = row.get(7)?;
            let decisions =
                serde_json::from_str::<Vec<String>>(&decisions_json).unwrap_or_default();
            let active_files =
                serde_json::from_str::<Vec<String>>(&active_files_json).unwrap_or_default();

            Ok(CheckpointDto {
                id: row.get(0)?,
                project_id: row.get(1)?,
                source_agent: row.get(2)?,
                summary: row.get(3)?,
                decisions,
                active_files,
                next_steps: row.get(6)?,
                is_auto_recovery: is_auto_int == 1,
                created_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("Failed to read checkpoints: {e}"))?;

    let mut results = Vec::new();
    for item in rows {
        results.push(item.map_err(|e| format!("Row decode error: {e}"))?);
    }
    Ok(results)
}

#[tauri::command]
fn set_window_mode(window: tauri::WebviewWindow, expanded: bool) -> Result<(), String> {
    let size = if expanded {
        LogicalSize::new(1020.0_f64, 700.0_f64)
    } else {
        LogicalSize::new(420.0_f64, 620.0_f64)
    };
    window
        .set_size(Size::Logical(size))
        .map_err(|e| format!("Failed to resize window: {e}"))?;
    if expanded {
        let _ = window.center();
    }
    Ok(())
}

fn show_main_window(app: &AppHandle, expanded: Option<bool>) {
    if let Some(window) = app.get_webview_window("main") {
        if let Some(expand) = expanded {
            let _ = set_window_mode(window.clone(), expand);
            let _ = app.emit("window-mode-changed", expand);
        }
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let open_item = MenuItem::with_id(app, "open", "Open MemBridge", true, None::<&str>)?;
            let expand_item =
                MenuItem::with_id(app, "expand", "Open Full Dashboard", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit MemBridge", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &expand_item, &quit_item])?;

            let tray_icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))
                .expect("valid embedded tray icon");

            let _tray = TrayIconBuilder::with_id("membridge-tray")
                .icon(tray_icon)
                .tooltip("MemBridge — Cross-AI Memory & Handoff")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app, Some(false)),
                    "expand" => show_main_window(app, Some(true)),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let is_visible = window.is_visible().unwrap_or(false);
                            if is_visible {
                                let _ = window.hide();
                            } else {
                                show_main_window(app, None);
                            }
                        }
                    }
                })
                .build(app)?;

            let app_handle = app.handle().clone();
            session_watcher::spawn_session_watcher(
                app_handle,
                Arc::new(|| {
                    let s = load_settings_internal();
                    (s.auto_recovery_enabled, PathBuf::from(s.db_path))
                }),
            );

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Keep tray app alive when closing the popover window
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_settings,
            save_app_settings,
            activate_license,
            deactivate_license,
            get_client_statuses,
            connect_clients,
            recover_latest_session,
            get_db_overview,
            list_projects,
            get_project_checkpoints,
            set_window_mode,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MemBridge desktop application");
}
