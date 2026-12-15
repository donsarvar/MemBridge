import React, { useState } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Cpu,
  Link2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import type { ClientStatus, ConnectOutcome } from "../types";

interface ClientsHubProps {
  clients: ClientStatus[];
  loading: boolean;
  autoBackup: boolean;
  autoRecoveryEnabled: boolean;
  expanded: boolean;
  onRefresh: () => Promise<void>;
  onConnect: (
    clientIds: string[] | null,
    createAll: boolean
  ) => Promise<ConnectOutcome[]>;
}

function ClientIcon({ id }: { id: string }) {
  switch (id) {
    case "claude-desktop":
      return <Bot className="h-4 w-4 text-amber-200" />;
    case "claude-code":
      return <Terminal className="h-4 w-4 text-amber-200" />;
    case "codex-cli":
      return <Cpu className="h-4 w-4 text-cyan-300" />;
    case "antigravity":
      return <Sparkles className="h-4 w-4 text-sky-300" />;
    default:
      return <Link2 className="h-4 w-4 text-slate-300" />;
  }
}

export const ClientsHub: React.FC<ClientsHubProps> = ({
  clients,
  loading,
  autoBackup,
  autoRecoveryEnabled,
  expanded,
  onRefresh,
  onConnect,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<ConnectOutcome[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const connectedCount = clients.filter((c) => c.configured).length;
  const totalCount = Math.max(clients.length, 4);
  const linkPercent = Math.round((connectedCount / totalCount) * 100);

  const handleConnectAll = async () => {
    setBusyId("ALL");
    setErrorMsg(null);
    try {
      const res = await onConnect(null, true);
      setOutcomes(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectOne = async (clientId: string) => {
    setBusyId(clientId);
    setErrorMsg(null);
    try {
      const res = await onConnect([clientId], false);
      setOutcomes(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Featured Glass Summary Card with Luminous Progress Bar */}
      <div className="glass-card-featured rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="glass-pill rounded-full px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                {linkPercent === 100 ? "All Linked" : "In progress"}
              </span>
              <span className="text-xs font-medium text-[#8FA3BF]">
                {connectedCount}/{totalCount} clients
              </span>
            </div>
            <h2 className="mt-2 text-base font-semibold tracking-tight text-[#F8FAFC]">
              AI Client Connection Hub
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8FA3BF]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span>
                {autoBackup ? ".bak backups" : "Direct write"} ·{" "}
                {autoRecoveryEnabled
                  ? "CLAUDE.md & AGENTS.md auto-save rules active"
                  : "Auto-save rule injection paused"}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading || busyId !== null}
              className="glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#F8FAFC] transition hover:border-sky-300/35 disabled:opacity-50"
              title="Re-scan AI client config paths"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-sky-300 ${
                  loading ? "animate-spin" : ""
                }`}
              />
              {expanded && <span>Refresh</span>}
            </button>

            <button
              type="button"
              onClick={() => void handleConnectAll()}
              disabled={busyId !== null}
              className="azure-cta inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>{busyId === "ALL" ? "Connecting..." : "Connect All"}</span>
            </button>
          </div>
        </div>

        {/* Glowing Cyan-to-Azure Progress Bar */}
        <div className="mt-3.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium">
            <span className="text-[#8FA3BF]">Bridge coverage</span>
            <span className="font-mono text-sky-200">{linkPercent}%</span>
          </div>
          <div className="azure-progress-track h-2 w-full overflow-hidden rounded-full">
            <div
              className="azure-progress-fill h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.max(linkPercent, 6)}%` }}
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="glass-card flex items-start gap-2 rounded-xl border-red-400/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          <span>{errorMsg}</span>
        </div>
      )}

      {outcomes.length > 0 && (
        <div className="glass-card rounded-2xl border-sky-400/25 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              Latest Sync Result
            </span>
            <button
              type="button"
              onClick={() => setOutcomes([])}
              className="text-[11px] text-[#8FA3BF] hover:text-[#F8FAFC]"
            >
              Dismiss
            </button>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-300">
            {outcomes.map((o) => (
              <li key={o.clientId} className="flex items-start gap-2">
                <span className="glass-pill mt-0.5 rounded-full px-2 py-0.2 font-mono text-[10px] uppercase text-sky-200">
                  {o.status}
                </span>
                <span className="min-w-0 flex-1 break-all text-[#8FA3BF]">
                  <strong className="text-[#F8FAFC]">{o.displayName}:</strong>{" "}
                  {o.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div
        className={
          expanded ? "grid grid-cols-1 gap-3 md:grid-cols-2" : "space-y-2.5"
        }
      >
        {clients.map((client) => {
          const isBusy = busyId === client.id || busyId === "ALL";
          const statusBadge = client.configured ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-400/12 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
              <CheckCircle2 className="h-3 w-3 text-sky-300" />
              Connected
            </span>
          ) : client.exists ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/25 bg-amber-400/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
              Ready to Link
            </span>
          ) : (
            <span className="glass-pill inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[#8FA3BF]">
              {client.detectedReason}
            </span>
          );

          return (
            <div
              key={client.id}
              className="glass-card flex flex-col justify-between gap-3 rounded-2xl p-3.5 transition hover:border-sky-300/30"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div className="glass-pill mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl">
                    <ClientIcon id={client.id} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium text-[#F8FAFC]">
                        {client.displayName}
                      </h3>
                      {statusBadge}
                    </div>
                    <p
                      className="mt-1 truncate font-mono text-[11px] text-[#8FA3BF]"
                      title={client.configPath}
                    >
                      {client.configPath}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-sky-200/10 pt-2.5">
                <span className="font-mono text-[11px] uppercase text-[#8FA3BF]">
                  {client.format} config
                </span>

                <button
                  type="button"
                  onClick={() => void handleConnectOne(client.id)}
                  disabled={isBusy}
                  className={
                    client.configured
                      ? "glass-pill rounded-full px-3 py-1 text-xs font-medium text-[#F8FAFC] transition hover:border-sky-300/40 disabled:opacity-50"
                      : "azure-cta rounded-full px-3 py-1 text-xs font-semibold text-slate-950 transition disabled:opacity-50"
                  }
                >
                  {isBusy
                    ? "Working..."
                    : client.configured
                      ? "Re-sync"
                      : "Connect"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
