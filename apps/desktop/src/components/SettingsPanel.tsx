import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  KeyRound,
  Radar,
  Save,
  Shield,
  Sparkles,
} from "lucide-react";
import type { AppSettings, DbOverview } from "../types";

interface SettingsPanelProps {
  settings: AppSettings;
  dbOverview: DbOverview;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onActivateLicense: (key: string, email?: string) => Promise<void>;
  onDeactivateLicense: () => Promise<void>;
}

function PillSwitch({
  checked,
  onToggle,
  ariaLabel,
}: {
  checked: boolean;
  onToggle: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onToggle}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-all duration-200 ${
        checked
          ? "border-sky-300/50 bg-gradient-to-r from-sky-400 to-blue-500 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
          : "border-white/15 bg-slate-800/80"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  dbOverview,
  onSaveSettings,
  onActivateLicense,
  onDeactivateLicense,
}) => {
  const [dbPath, setDbPath] = useState(settings.dbPath);
  const [autoBackup, setAutoBackup] = useState(settings.autoBackup);
  const [autoRecoveryEnabled, setAutoRecoveryEnabled] = useState(
    settings.autoRecoveryEnabled
  );
  const [licenseKey, setLicenseKey] = useState(settings.licenseKey);
  const [licenseEmail, setLicenseEmail] = useState(settings.licenseEmail ?? "");
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    setDbPath(settings.dbPath);
    setAutoBackup(settings.autoBackup);
    setAutoRecoveryEnabled(settings.autoRecoveryEnabled);
    setLicenseKey(settings.licenseKey);
    setLicenseEmail(settings.licenseEmail ?? "");
  }, [settings]);

  const isPro = settings.licenseStatus === "pro";

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings({
        ...settings,
        dbPath: dbPath.trim() || settings.dbPath,
        autoBackup,
        autoRecoveryEnabled,
      });
      setFeedback({
        type: "ok",
        text: "Settings saved to ~/.membridge/settings.json.",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBackup = async () => {
    const nextVal = !autoBackup;
    setAutoBackup(nextVal);
    setFeedback(null);
    try {
      await onSaveSettings({
        ...settings,
        dbPath: dbPath.trim() || settings.dbPath,
        autoBackup: nextVal,
        autoRecoveryEnabled,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleToggleAutoRecovery = async () => {
    const nextVal = !autoRecoveryEnabled;
    setAutoRecoveryEnabled(nextVal);
    setFeedback(null);
    try {
      await onSaveSettings({
        ...settings,
        dbPath: dbPath.trim() || settings.dbPath,
        autoBackup,
        autoRecoveryEnabled: nextVal,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleLicenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivating(true);
    setFeedback(null);
    try {
      await onActivateLicense(licenseKey, licenseEmail);
      setFeedback({ type: "ok", text: "MemBridge Pro license activated." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setActivating(false);
    }
  };

  const handleDeactivate = async () => {
    setActivating(true);
    setFeedback(null);
    try {
      await onDeactivateLicense();
      setFeedback({ type: "ok", text: "License deactivated." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`glass-card rounded-2xl p-3 text-xs ${
            feedback.type === "ok"
              ? "border-sky-400/35 text-sky-100"
              : "border-red-400/35 text-red-200"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSave(e)}
        className="glass-card space-y-4 rounded-2xl p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-sky-300" />
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Storage, Recovery & Safety
            </h3>
          </div>
          <span className="glass-pill rounded-full px-2.5 py-0.5 text-[11px] text-sky-200">
            {dbOverview.dbExists
              ? `${dbOverview.projectCount} projects · ${dbOverview.totalCheckpoints} checkpoints`
              : "DB initializes on first checkpoint"}
          </span>
        </div>

        <div>
          <label
            htmlFor="db-path-input"
            className="block text-xs font-medium text-[#F8FAFC]"
          >
            SQLite Database Path
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="db-path-input"
              type="text"
              value={dbPath}
              onChange={(e) => setDbPath(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-sky-200/15 bg-[#070B14]/80 px-3 py-1.5 font-mono text-xs text-[#F8FAFC] focus:border-sky-400/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving}
              className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-[#F8FAFC] transition hover:border-sky-300/40 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5 text-sky-300" />
              Save
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-sky-200/10 pt-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#F8FAFC]">
              <Radar className="h-3.5 w-3.5 text-sky-300" />
              Auto-Checkpoint Rules & Background Watcher
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#8FA3BF]">
              Monitors Claude Code, Claude Desktop, and Codex CLI session logs
              every ~10s for crash/limit recovery and injects auto-save rules into{" "}
              <code className="font-mono text-sky-200">CLAUDE.md</code> /{" "}
              <code className="font-mono text-sky-200">AGENTS.md</code>.
            </p>
          </div>
          <PillSwitch
            checked={autoRecoveryEnabled}
            onToggle={() => void handleToggleAutoRecovery()}
            ariaLabel="Auto-Checkpoint Rules & Background Watcher"
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-sky-200/10 pt-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#F8FAFC]">
              <Shield className="h-3.5 w-3.5 text-sky-300" />
              Auto-backup client configs (.bak)
            </div>
            <p className="mt-0.5 text-[11px] text-[#8FA3BF]">
              Always copy existing MCP configs and rule files to a{" "}
              <code className="font-mono text-sky-200">.bak</code> file before
              writing changes.
            </p>
          </div>
          <PillSwitch
            checked={autoBackup}
            onToggle={() => void handleToggleBackup()}
            ariaLabel="Auto-backup client configs"
          />
        </div>
      </form>

      <form
        onSubmit={(e) => void handleLicenseSubmit(e)}
        className="glass-card-featured space-y-3.5 rounded-2xl p-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-sky-300" />
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              MemBridge Pro License
            </h3>
          </div>
          {isPro ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-300/35 bg-sky-400/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-100">
              <CheckCircle2 className="h-3 w-3 text-sky-300" />
              Pro Active
            </span>
          ) : (
            <span className="glass-pill rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[#8FA3BF]">
              Free Edition
            </span>
          )}
        </div>

        <p className="text-xs leading-relaxed text-[#8FA3BF]">
          Activate a commercial license key (LemonSqueezy / Stripe ready) to
          unlock encrypted cloud sync, team shared workspaces, and unlimited
          recovery history.
        </p>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="license-key-input"
              className="block text-xs font-medium text-[#F8FAFC]"
            >
              License Key
            </label>
            <input
              id="license-key-input"
              type="text"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              placeholder="MEMB-XXXX-XXXX-XXXX"
              disabled={isPro}
              className="mt-1 w-full rounded-xl border border-sky-200/15 bg-[#070B14]/80 px-3 py-1.5 font-mono text-xs text-[#F8FAFC] placeholder:text-[#8FA3BF]/50 focus:border-sky-400/50 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="license-email-input"
              className="block text-xs font-medium text-[#F8FAFC]"
            >
              Billing Email (optional)
            </label>
            <input
              id="license-email-input"
              type="email"
              value={licenseEmail}
              onChange={(e) => setLicenseEmail(e.target.value)}
              placeholder="you@company.com"
              disabled={isPro}
              className="mt-1 w-full rounded-xl border border-sky-200/15 bg-[#070B14]/80 px-3 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#8FA3BF]/50 focus:border-sky-400/50 focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {isPro ? (
            <button
              type="button"
              onClick={() => void handleDeactivate()}
              disabled={activating}
              className="glass-pill rounded-full px-3.5 py-1.5 text-xs font-medium text-[#F8FAFC] transition hover:border-sky-300/40 disabled:opacity-50"
            >
              Deactivate Key
            </button>
          ) : (
            <button
              type="submit"
              disabled={activating || !licenseKey.trim()}
              className="azure-cta inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold text-slate-950 transition disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {activating ? "Activating..." : "Activate License"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
