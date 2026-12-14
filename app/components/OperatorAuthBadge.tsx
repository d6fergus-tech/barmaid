"use client";

import React, { useEffect, useState, useCallback } from "react";

interface OperatorSessionStatus {
  authenticated: boolean;
  operatorId: string | null;
  authConfigured: boolean;
}

export default function OperatorAuthBadge() {
  const [status, setStatus] = useState<OperatorSessionStatus>({
    authenticated: false,
    operatorId: null,
    authConfigured: true,
  });
  const [checking, setChecking] = useState<boolean>(true);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [operatorIdInput, setOperatorIdInput] = useState<string>("d6-operator");
  const [passcodeInput, setPasscodeInput] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshSessionStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/operator/session", {
        method: "GET",
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | Partial<OperatorSessionStatus>
        | null;
      if (data) {
        setStatus({
          authenticated: Boolean(data.authenticated),
          operatorId:
            typeof data.operatorId === "string" ? data.operatorId : null,
          authConfigured: data.authConfigured !== false,
        });
      }
    } catch {
      // Keep default locked state on network failure
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refreshSessionStatus();
  }, [refreshSessionStatus]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) {
      setErrorMsg("Enter the server operator passcode.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    const submittedPasscode = passcodeInput;
    // Immediately scrub input buffer
    setPasscodeInput("");

    try {
      const res = await fetch("/api/operator/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operatorId: operatorIdInput.trim() || "d6-operator",
          passcode: submittedPasscode,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        success?: boolean;
        operatorId?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.success) {
        setErrorMsg(
          data?.error || `Authentication failed (HTTP ${res.status}).`
        );
        return;
      }

      setStatus({
        authenticated: true,
        operatorId: data.operatorId || operatorIdInput.trim() || "d6-operator",
        authConfigured: true,
      });
      setIsModalOpen(false);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("barmaid-operator-auth-changed"));
      }
    } catch {
      setErrorMsg("Unable to reach /api/operator/session.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLockSession = async () => {
    try {
      await fetch("/api/operator/session", { method: "DELETE" });
    } catch {
      // Ignore network error
    }
    setStatus((prev) => ({
      ...prev,
      authenticated: false,
      operatorId: null,
    }));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("barmaid-operator-auth-changed"));
    }
  };

  if (checking) {
    return (
      <span className="px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-500">
        Auth...
      </span>
    );
  }

  return (
    <>
      {status.authenticated ? (
        <div className="bg-emerald-950/80 border border-emerald-700/60 text-emerald-300 rounded-full px-3 py-1 text-xs font-semibold flex items-center space-x-2">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-mono text-[11px]">
            Op: {status.operatorId || "d6-operator"}
          </span>
          <button
            type="button"
            onClick={handleLockSession}
            title="Sign out operator session and clear ephemeral POS vault"
            className="text-[10px] font-mono text-slate-400 hover:text-rose-300 transition cursor-pointer"
          >
            [Lock]
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setPasscodeInput("");
            setIsModalOpen(true);
          }}
          className={`px-3 py-1 rounded-full border text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer ${
            status.authConfigured
              ? "bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/50 text-amber-300"
              : "bg-rose-950/70 hover:bg-rose-900/70 border-rose-500/50 text-rose-200"
          }`}
        >
          <span>{status.authConfigured ? "🔒 Unlock Operator" : "⚠️ Auth Unconfigured"}</span>
        </button>
      )}

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="operator-auth-modal-title"
          onClick={() => !submitting && setIsModalOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono uppercase text-amber-400">
                  Server-Side API Protection
                </span>
                <h2
                  id="operator-auth-modal-title"
                  className="text-base font-extrabold text-white mt-0.5"
                >
                  Unlock BarMaid Operator Session
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="h-7 w-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUnlockSubmit} className="p-5 space-y-4">
              {!status.authConfigured && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 text-xs text-rose-200 leading-relaxed">
                  Server environment variable{" "}
                  <code className="font-mono text-amber-300">
                    BARMAID_OPERATOR_SECRET
                  </code>{" "}
                  is not configured yet. Add a 12+ character passcode to{" "}
                  <code className="font-mono">.env.local</code> (and Vercel) to
                  enable API calls.
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              <div>
                <label
                  htmlFor="barmaid-operator-id"
                  className="text-xs font-semibold text-slate-200 block mb-1"
                >
                  Operator Identity (Audit Log Label)
                </label>
                <input
                  id="barmaid-operator-id"
                  type="text"
                  value={operatorIdInput}
                  onChange={(e) => setOperatorIdInput(e.target.value)}
                  placeholder="d6-operator"
                  autoComplete="username"
                  className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2 text-xs text-white font-mono focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="barmaid-operator-passcode"
                  className="text-xs font-semibold text-slate-200 block mb-1"
                >
                  Operator Passcode
                </label>
                <input
                  id="barmaid-operator-passcode"
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter BARMAID_OPERATOR_SECRET"
                  autoComplete="current-password"
                  className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3.5 py-2 text-xs text-white font-mono focus:outline-none"
                />
                <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                  Issues a signed <code className="font-mono">HttpOnly</code>{" "}
                  server session cookie for OCR, POS handshake, and catalog
                  sync. Never stored in browser{" "}
                  <code className="font-mono">localStorage</code>.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  {submitting ? "Verifying..." : "Unlock Session"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
