import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ClientId, ClientTarget } from "../types/index.js";

export interface TargetDetectionOptions {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export function getClaudeDesktopConfigPath(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv
): string {
  if (platform === "darwin") {
    return path.join(
      homeDir,
      "Library",
      "Application Support",
      "Claude",
      "claude_desktop_config.json"
    );
  }
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, "Claude", "claude_desktop_config.json");
  }
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  return path.join(xdgConfig, "Claude", "claude_desktop_config.json");
}

export function detectClientTargets(
  options: TargetDetectionOptions = {}
): ClientTarget[] {
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? os.homedir();
  const env = options.env ?? process.env;

  const claudeDesktopPath = getClaudeDesktopConfigPath(platform, homeDir, env);
  const claudeDesktopDir = path.dirname(claudeDesktopPath);
  const claudeDesktopExists = fs.existsSync(claudeDesktopPath);
  const claudeDesktopDirExists = fs.existsSync(claudeDesktopDir);

  const claudeCodePath = path.join(homeDir, ".claude.json");
  const claudeCodeDir = path.join(homeDir, ".claude");
  const claudeCodeExists = fs.existsSync(claudeCodePath);
  const claudeCodeDirExists = fs.existsSync(claudeCodeDir);

  const codexHome = env.CODEX_HOME?.trim() || path.join(homeDir, ".codex");
  const codexConfigPath = path.join(codexHome, "config.toml");
  const codexExists = fs.existsSync(codexConfigPath);
  const codexDirExists = fs.existsSync(codexHome);

  const antigravityPath = path.join(
    homeDir,
    ".gemini",
    "config",
    "mcp_config.json"
  );
  const geminiDir = path.join(homeDir, ".gemini");
  const antigravityExists = fs.existsSync(antigravityPath);
  const geminiDirExists = fs.existsSync(geminiDir);

  return [
    {
      id: "claude-desktop",
      displayName: "Claude Desktop",
      format: "json",
      configPath: claudeDesktopPath,
      exists: claudeDesktopExists,
      detectedReason: claudeDesktopExists
        ? "Config file found"
        : claudeDesktopDirExists
          ? "Claude Desktop directory found"
          : "Not detected",
    },
    {
      id: "claude-code",
      displayName: "Claude Code",
      format: "json",
      configPath: claudeCodePath,
      exists: claudeCodeExists,
      detectedReason: claudeCodeExists
        ? "Config file found"
        : claudeCodeDirExists
          ? "Claude Code directory (~/.claude) found"
          : "Not detected",
    },
    {
      id: "codex-cli",
      displayName: "OpenAI Codex CLI",
      format: "toml",
      configPath: codexConfigPath,
      exists: codexExists,
      detectedReason: codexExists
        ? "Config file found"
        : codexDirExists
          ? "Codex directory (~/.codex) found"
          : "Not detected",
    },
    {
      id: "antigravity",
      displayName: "Antigravity",
      format: "json",
      configPath: antigravityPath,
      exists: antigravityExists,
      detectedReason: antigravityExists
        ? "Config file found"
        : geminiDirExists
          ? "Gemini/Antigravity directory (~/.gemini) found"
          : "Not detected",
    },
  ];
}

export function isTargetDetected(target: ClientTarget): boolean {
  return target.exists || target.detectedReason !== "Not detected";
}

export const ALL_CLIENT_IDS: readonly ClientId[] = [
  "claude-desktop",
  "claude-code",
  "codex-cli",
  "antigravity",
] as const;
