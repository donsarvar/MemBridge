import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemBridgeDB } from "../src/db/database.js";
import { createMemBridgeMcpServer } from "../src/server/mcp.js";

describe("MemBridge MCP Server", () => {
  let tmpDir: string;
  let db: MemBridgeDB;
  let client: Client;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "membridge-mcp-test-"));
    db = await MemBridgeDB.open(path.join(tmpDir, "memory.db"));
    const server = createMemBridgeMcpServer(db);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    client = new Client({ name: "test-client", version: "1.0.0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
  });

  afterEach(async () => {
    await client.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("registers all four required MemBridge tools", async () => {
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "get_project_history",
      "list_projects",
      "load_checkpoint",
      "save_checkpoint",
    ]);
  });

  it("supports full cross-AI checkpoint save, load, list, and history workflow", async () => {
    const save1 = await client.callTool({
      name: "save_checkpoint",
      arguments: {
        project: "billing-service",
        source_agent: "claude",
        summary: "Designed Stripe webhook handler and database migrations.",
        decisions: ["Use idempotency keys on invoice webhooks"],
        active_files: ["src/webhooks/stripe.ts"],
        next_steps: "Implement retry queue worker.",
        tech_stack: "Node.js, TypeScript, PostgreSQL",
      },
    });
    expect(save1.isError).toBeFalsy();
    const save1Text = (save1.content as Array<{ text: string }>)[0].text;
    expect(save1Text).toContain("Checkpoint #1 saved");
    expect(save1Text).toContain("billing-service");

    const save2 = await client.callTool({
      name: "save_checkpoint",
      arguments: {
        project: "billing-service",
        source_agent: "codex",
        summary: "Built retry queue worker and added unit tests.",
        decisions: ["Exponential backoff capped at 1h"],
        active_files: ["src/workers/retry.ts", "tests/retry.test.ts"],
        next_steps: "Deploy staging smoke test via Antigravity.",
      },
    });
    expect(save2.isError).toBeFalsy();

    const loaded = await client.callTool({
      name: "load_checkpoint",
      arguments: {
        project: "billing-service",
        history_limit: 2,
      },
    });
    const loadedText = (loaded.content as Array<{ text: string }>)[0].text;
    expect(loadedText).toContain("# MemBridge Handoff: `billing-service`");
    expect(loadedText).toContain("**Last Agent:** `codex`");
    expect(loadedText).toContain("## Current State");
    expect(loadedText).toContain("Built retry queue worker");
    expect(loadedText).toContain("`src/workers/retry.ts`");
    expect(loadedText).toContain("Deploy staging smoke test via Antigravity.");
    expect(loadedText).toContain("## Prior Checkpoints (1)");
    expect(loadedText).toContain("Designed Stripe webhook handler");

    const listed = await client.callTool({
      name: "list_projects",
      arguments: {},
    });
    const listText = (listed.content as Array<{ text: string }>)[0].text;
    expect(listText).toContain("`billing-service`");
    expect(listText).toContain("`codex`");

    const history = await client.callTool({
      name: "get_project_history",
      arguments: { project: "billing-service" },
    });
    const historyText = (history.content as Array<{ text: string }>)[0].text;
    const claudeIdx = historyText.indexOf("#1 — `claude`");
    const codexIdx = historyText.indexOf("#2 — `codex`");
    expect(claudeIdx).toBeGreaterThan(-1);
    expect(codexIdx).toBeGreaterThan(claudeIdx);
  });

  it("handles unknown projects gracefully on load_checkpoint", async () => {
    const result = await client.callTool({
      name: "load_checkpoint",
      arguments: { project: "non-existent-project" },
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ text: string }>)[0].text;
    expect(text).toContain("was not found in MemBridge");
  });
});
