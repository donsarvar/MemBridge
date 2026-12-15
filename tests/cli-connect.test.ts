import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_SAVE_RULE_END,
  AUTO_SAVE_RULE_START,
  connectTargets,
  injectGlobalAutoCheckpointRules,
  isServerConfiguredInFile,
  upsertTomlMcpSection,
} from "../src/cli/injector.js";
import { detectClientTargets } from "../src/cli/targets.js";
import type { McpServerCommandSpec } from "../src/types/index.js";

describe("MemBridge CLI Auto-Installer", () => {
  let tmpHome: string;
  const spec: McpServerCommandSpec = {
    command: "node",
    args: ["/opt/membridge/dist/server/index.js"],
  };

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "membridge-cli-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  it("resolves OS-specific config paths for macOS, Windows, and Linux", () => {
    const macTargets = detectClientTargets({
      platform: "darwin",
      homeDir: "/Users/alice",
      env: {},
    });
    expect(
      macTargets.find((t) => t.id === "claude-desktop")?.configPath
    ).toBe(
      "/Users/alice/Library/Application Support/Claude/claude_desktop_config.json"
    );
    expect(macTargets.find((t) => t.id === "antigravity")?.configPath).toBe(
      "/Users/alice/.gemini/config/mcp_config.json"
    );
    expect(macTargets.find((t) => t.id === "claude-code")?.configPath).toBe(
      "/Users/alice/.claude.json"
    );
    expect(macTargets.find((t) => t.id === "codex-cli")?.configPath).toBe(
      "/Users/alice/.codex/config.toml"
    );

    const winTargets = detectClientTargets({
      platform: "win32",
      homeDir: "C:\\Users\\alice",
      env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" },
    });
    expect(
      winTargets.find((t) => t.id === "claude-desktop")?.configPath
    ).toContain("Claude");
  });

  it("injects into detected JSON and TOML configs with .bak backups and preserves existing entries", () => {
    // Seed existing Claude Code (~/.claude.json), Antigravity (~/.gemini/config/mcp_config.json), and Codex (~/.codex/config.toml)
    const claudeCodePath = path.join(tmpHome, ".claude.json");
    const originalClaudeCode = JSON.stringify(
      {
        theme: "dark",
        mcpServers: {
          github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
        },
      },
      null,
      2
    );
    fs.writeFileSync(claudeCodePath, originalClaudeCode, "utf8");

    const antigravityPath = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    fs.mkdirSync(path.dirname(antigravityPath), { recursive: true });
    const originalAntigravity = JSON.stringify({ mcpServers: {} }, null, 2);
    fs.writeFileSync(antigravityPath, originalAntigravity, "utf8");

    const codexPath = path.join(tmpHome, ".codex", "config.toml");
    fs.mkdirSync(path.dirname(codexPath), { recursive: true });
    const originalCodex = `model = "o3"\n\n[mcp_servers.filesystem]\ncommand = "npx"\nargs = ["-y", "fs-server"]\n`;
    fs.writeFileSync(codexPath, originalCodex, "utf8");

    const targets = detectClientTargets({
      platform: "linux",
      homeDir: tmpHome,
      env: {},
    });

    const outcomes = connectTargets(targets, spec);

    const claudeDesktopOutcome = outcomes.find(
      (o) => o.target.id === "claude-desktop"
    );
    expect(claudeDesktopOutcome?.status).toBe("skipped");

    const claudeCodeOutcome = outcomes.find((o) => o.target.id === "claude-code");
    expect(claudeCodeOutcome?.status).toBe("updated");
    expect(claudeCodeOutcome?.backupPath).toBe(`${claudeCodePath}.bak`);
    expect(fs.readFileSync(`${claudeCodePath}.bak`, "utf8")).toBe(
      originalClaudeCode
    );

    const updatedClaudeCode = JSON.parse(fs.readFileSync(claudeCodePath, "utf8"));
    expect(updatedClaudeCode.theme).toBe("dark");
    expect(updatedClaudeCode.mcpServers.github).toBeDefined();
    expect(updatedClaudeCode.mcpServers.membridge).toEqual(spec);

    const antigravityOutcome = outcomes.find(
      (o) => o.target.id === "antigravity"
    );
    expect(antigravityOutcome?.status).toBe("updated");
    expect(fs.existsSync(`${antigravityPath}.bak`)).toBe(true);
    expect(isServerConfiguredInFile(antigravityOutcome!.target)).toBe(true);

    const codexOutcome = outcomes.find((o) => o.target.id === "codex-cli");
    expect(codexOutcome?.status).toBe("updated");
    expect(fs.readFileSync(`${codexPath}.bak`, "utf8")).toBe(originalCodex);
    const updatedCodex = fs.readFileSync(codexPath, "utf8");
    expect(updatedCodex).toContain(`model = "o3"`);
    expect(updatedCodex).toContain("[mcp_servers.filesystem]");
    expect(updatedCodex).toContain("[mcp_servers.membridge]");
    expect(updatedCodex).toContain(`command = "node"`);
    expect(isServerConfiguredInFile(codexOutcome!.target)).toBe(true);

    // Re-running connect is idempotent and reports unchanged
    const secondRun = connectTargets(targets, spec);
    expect(
      secondRun.find((o) => o.target.id === "claude-code")?.status
    ).toBe("unchanged");
    expect(
      secondRun.find((o) => o.target.id === "codex-cli")?.status
    ).toBe("unchanged");
  });

  it("refuses to overwrite malformed JSON configs and supports dry-run", () => {
    const claudeCodePath = path.join(tmpHome, ".claude.json");
    fs.writeFileSync(claudeCodePath, "{ invalid json", "utf8");

    const targets = detectClientTargets({
      platform: "linux",
      homeDir: tmpHome,
      env: {},
    });

    const dryOutcomes = connectTargets(targets, spec, {
      dryRun: true,
      forceAll: true,
    });
    expect(dryOutcomes.find((o) => o.target.id === "antigravity")?.status).toBe(
      "created"
    );
    expect(
      fs.existsSync(path.join(tmpHome, ".gemini", "config", "mcp_config.json"))
    ).toBe(false);

    const realOutcomes = connectTargets(targets, spec);
    const claudeCodeOutcome = realOutcomes.find(
      (o) => o.target.id === "claude-code"
    );
    expect(claudeCodeOutcome?.status).toBe("error");
    expect(fs.readFileSync(claudeCodePath, "utf8")).toBe("{ invalid json");
  });

  it("escapes Windows backslashes in TOML sections", () => {
    const { nextContent, changed } = upsertTomlMcpSection("", "membridge", {
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: ["C:\\Users\\alice\\MemBridge\\dist\\server\\index.js"],
    });
    expect(changed).toBe(true);
    expect(nextContent).toContain(
      'command = "C:\\\\Program Files\\\\nodejs\\\\node.exe"'
    );
    expect(nextContent).toContain(
      'args = ["C:\\\\Users\\\\alice\\\\MemBridge\\\\dist\\\\server\\\\index.js"]'
    );
  });

  it("injects delimited auto-checkpoint rules into CLAUDE.md and AGENTS.md idempotently with .bak backups", () => {
    const claudeDir = path.join(tmpHome, ".claude");
    const codexDir = path.join(tmpHome, ".codex");
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(codexDir, { recursive: true });

    const claudeMd = path.join(claudeDir, "CLAUDE.md");
    const originalClaudeMd = "# Custom User Rules\nAlways use strict TypeScript.\n";
    fs.writeFileSync(claudeMd, originalClaudeMd, "utf8");

    const outcomes = injectGlobalAutoCheckpointRules({
      homeDir: tmpHome,
      env: {},
    });

    const claudeOut = outcomes.find((o) => o.clientId === "claude-code");
    const codexOut = outcomes.find((o) => o.clientId === "codex-cli");
    expect(claudeOut?.status).toBe("updated");
    expect(claudeOut?.backupPath).toBe(`${claudeMd}.bak`);
    expect(fs.readFileSync(`${claudeMd}.bak`, "utf8")).toBe(originalClaudeMd);

    const nextClaudeMd = fs.readFileSync(claudeMd, "utf8");
    expect(nextClaudeMd).toContain("Always use strict TypeScript.");
    expect(nextClaudeMd).toContain(AUTO_SAVE_RULE_START);
    expect(nextClaudeMd).toContain(AUTO_SAVE_RULE_END);
    expect(nextClaudeMd).toContain("membridge:save_checkpoint");

    expect(codexOut?.status).toBe("created");
    const agentsMd = path.join(codexDir, "AGENTS.md");
    expect(fs.existsSync(agentsMd)).toBe(true);
    expect(fs.readFileSync(agentsMd, "utf8")).toContain(AUTO_SAVE_RULE_START);

    // Re-running is idempotent and does not duplicate the block
    const secondRun = injectGlobalAutoCheckpointRules({
      homeDir: tmpHome,
      env: {},
    });
    expect(secondRun.every((o) => o.status === "unchanged")).toBe(true);
  });
});
