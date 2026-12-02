"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FolderKanban,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { formatShortDate } from "@/lib/format";
import type { ProjectApprovalRequestRecord } from "./types";

interface ProjectApprovalsViewProps {
  requests: ProjectApprovalRequestRecord[];
  isAdmin: boolean;
  currentUserId: string;
  onChanged: (toastMessage?: string) => void;
}

export default function ProjectApprovalsView({
  requests,
  isAdmin,
  currentUserId,
  onChanged,
}: ProjectApprovalsViewProps) {
  const { locale, t } = useI18n();
  const [filter, setFilter] = useState<"PENDING" | "ALL">("PENDING");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmApproveReq, setConfirmApproveReq] = useState<ProjectApprovalRequestRecord | null>(
    null
  );
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [optimisticById, setOptimisticById] = useState<
    Record<string, ProjectApprovalRequestRecord["status"]>
  >({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mergedRequests = useMemo(
    () =>
      requests.map((r) =>
        optimisticById[r.id] && r.status === "PENDING"
          ? { ...r, status: optimisticById[r.id] }
          : r
      ),
    [requests, optimisticById]
  );

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    mergedRequests.forEach((r) => {
      if (r.status === "PENDING") pending += 1;
      else if (r.status === "APPROVED") approved += 1;
      else if (r.status === "REJECTED") rejected += 1;
    });
    return { pending, approved, rejected };
  }, [mergedRequests]);

  const visibleRequests = useMemo(() => {
    if (filter === "PENDING") {
      return mergedRequests.filter((r) => r.status === "PENDING");
    }
    return mergedRequests;
  }, [mergedRequests, filter]);

  const handleDecision = async (id: string, decision: "APPROVE" | "REJECT") => {
    setBusyId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/project-approvals/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          reviewNote: notesById[id]?.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to review approval request");
        return;
      }
      setOptimisticById((prev) => ({
        ...prev,
        [id]: decision === "APPROVE" ? "APPROVED" : "REJECTED",
      }));
      setConfirmApproveReq(null);
      onChanged(
        decision === "APPROVE" ? t.projects.statusApproved : t.projects.statusRejected
      );
    } catch {
      setErrorMsg("Failed to review approval request");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (id: string) => {
    setBusyId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/project-approvals/${id}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to cancel approval request");
        return;
      }
      onChanged();
    } catch {
      setErrorMsg("Failed to cancel approval request");
    } finally {
      setBusyId(null);
    }
  };

  const getStatusBadge = (status: ProjectApprovalRequestRecord["status"]) => {
    if (status === "APPROVED") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--ok-bg)] border border-[var(--ok-stroke)] text-[11px] font-semibold text-[var(--ok)]">
          <CheckCircle2 className="w-3 h-3" />
          {t.projects.statusApproved}
        </span>
      );
    }
    if (status === "REJECTED") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--err-bg)] border border-[var(--err-stroke)] text-[11px] font-semibold text-[var(--err)]">
          <XCircle className="w-3 h-3" />
          {t.projects.statusRejected}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--warn-bg)] border border-[var(--warn-stroke)] text-[11px] font-semibold text-[var(--warn)]">
        <Clock className="w-3 h-3" />
        {t.projects.statusPending}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[22px] p-5 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--brand)]" />
            <h2 className="font-heading font-bold text-base text-[var(--text-ink)]">
              {t.projects.approvalQueueTitle}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-muted)]">{t.projects.approvalQueueDesc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-[var(--warn-bg)] border border-[var(--warn-stroke)] text-[11px] font-mono-code font-semibold text-[var(--warn)]">
            {counts.pending} {t.projects.statusPending}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-[var(--ok-bg)] border border-[var(--ok-stroke)] text-[11px] font-mono-code font-semibold text-[var(--ok)]">
            {counts.approved} {t.projects.statusApproved}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-[var(--err-bg)] border border-[var(--err-stroke)] text-[11px] font-mono-code font-semibold text-[var(--err)]">
            {counts.rejected} {t.projects.statusRejected}
          </span>

          <div className="inline-flex items-center bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-full p-0.5 ml-1">
            <button
              type="button"
              onClick={() => setFilter("PENDING")}
              className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                filter === "PENDING"
                  ? "bg-[var(--bg-surface)] text-[var(--brand)] shadow-2xs"
                  : "text-[var(--text-ink2)]"
              }`}
            >
              {t.projects.filterPending}
            </button>
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                filter === "ALL"
                  ? "bg-[var(--bg-surface)] text-[var(--brand)] shadow-2xs"
                  : "text-[var(--text-ink2)]"
              }`}
            >
              {t.projects.filterAll}
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-[var(--err-bg)] border border-[var(--err-stroke)] text-xs font-medium text-[var(--err)]">
          {errorMsg}
        </div>
      )}

      {visibleRequests.length === 0 ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[22px] p-10 text-center text-xs text-[var(--text-muted)]">
          {t.projects.noApprovalRequests}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleRequests.map((req) => {
            const isBusy = busyId === req.id;
            const taskCount = req.project?._count?.tasks ?? 0;
            const canCancel =
              req.status === "PENDING" && (isAdmin || req.requestedById === currentUserId);

            return (
              <div
                key={req.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[20px] p-4 sm:p-5 shadow-xs space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--err-bg)] border border-[var(--err-stroke)] text-[10px] font-mono-code font-bold text-[var(--err)]">
                        <Trash2 className="w-3 h-3" />
                        DELETE PROJECT
                      </span>
                      {getStatusBadge(req.status)}
                      {req.project && (
                        <span className="text-[11px] font-mono-code text-[var(--text-muted)]">
                          {taskCount} {t.projects.tasksLinkedLabel}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <FolderKanban className="w-4 h-4 text-[var(--brand)] shrink-0" />
                      <h3 className="font-heading font-bold text-sm sm:text-base text-[var(--text-ink)] truncate">
                        {req.projectName}
                      </h3>
                    </div>
                  </div>

                  <span className="text-[11px] font-mono-code text-[var(--text-muted)] shrink-0">
                    {formatShortDate(req.createdAt, locale)}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs bg-[var(--bg-muted)]/60 border border-[var(--border-subtle)] rounded-xl p-3">
                  <div>
                    <span className="text-[var(--text-muted)]">{t.projects.requestedByLabel}: </span>
                    <span className="font-semibold text-[var(--text-ink)]">
                      {req.requestedBy.name}
                    </span>
                    {req.requestedBy.jobDesk && (
                      <span className="text-[var(--text-muted)]"> · {req.requestedBy.jobDesk}</span>
                    )}
                  </div>
                  {req.reason && (
                    <div>
                      <span className="text-[var(--text-muted)]">{t.projects.reasonLabel}: </span>
                      <span className="text-[var(--text-ink)]">{req.reason}</span>
                    </div>
                  )}
                  {req.reviewedBy && (
                    <div>
                      <span className="text-[var(--text-muted)]">{t.projects.reviewedByLabel}: </span>
                      <span className="font-semibold text-[var(--text-ink)]">
                        {req.reviewedBy.name}
                      </span>
                      {req.reviewedAt && (
                        <span className="text-[var(--text-muted)]">
                          {" "}
                          · {formatShortDate(req.reviewedAt, locale)}
                        </span>
                      )}
                    </div>
                  )}
                  {req.reviewNote && (
                    <div>
                      <span className="text-[var(--text-muted)]">{t.projects.reviewNoteLabel}: </span>
                      <span className="text-[var(--text-ink)]">{req.reviewNote}</span>
                    </div>
                  )}
                </div>

                {req.status === "PENDING" && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                    {isAdmin ? (
                      <>
                        <input
                          type="text"
                          value={notesById[req.id] ?? ""}
                          onChange={(e) =>
                            setNotesById((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder={t.projects.reviewNotePlaceholder}
                          disabled={isBusy}
                          className="flex-1 px-3 py-1.5 rounded-xl bg-[var(--bg-muted)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
                        />
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDecision(req.id, "REJECT")}
                            disabled={isBusy}
                            className="px-3.5 py-1.5 rounded-full border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-ink2)] hover:text-[var(--text-ink)] cursor-pointer disabled:opacity-50"
                          >
                            {t.projects.rejectRequest}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmApproveReq(req)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--err)] text-white dark:text-[#161A26] text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t.projects.approveAndDelete}</span>
                          </button>
                        </div>
                      </>
                    ) : canCancel ? (
                      <div className="flex items-center justify-end w-full">
                        <button
                          type="button"
                          onClick={() => handleCancel(req.id)}
                          disabled={isBusy}
                          className="px-3 py-1.5 rounded-full border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-ink2)] cursor-pointer disabled:opacity-50"
                        >
                          {t.projects.cancelRequest}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {confirmApproveReq && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-[var(--err)]">
                <Trash2 className="w-4 h-4 shrink-0" />
                <h3 className="font-heading font-bold text-sm sm:text-base text-[var(--text-ink)]">
                  {t.projects.approveDeleteModalTitle}
                </h3>
              </div>
              <p className="text-xs text-[var(--text-ink2)] leading-relaxed">
                {t.projects.approveDeleteModalDesc}
              </p>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1 text-xs">
                <div className="font-bold text-[var(--text-ink)] truncate">
                  {confirmApproveReq.projectName}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] font-mono-code">
                  {confirmApproveReq.project?._count?.tasks ?? 0} {t.projects.tasksLinkedLabel} ·{" "}
                  {t.projects.requestedByLabel}: {confirmApproveReq.requestedBy.name}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setConfirmApproveReq(null)}
                disabled={busyId === confirmApproveReq.id}
                className="px-3.5 py-1.5 rounded-full border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-ink2)] cursor-pointer disabled:opacity-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleDecision(confirmApproveReq.id, "APPROVE")}
                disabled={busyId === confirmApproveReq.id}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--err)] text-white dark:text-[#161A26] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyId === confirmApproveReq.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t.projects.confirmApproveDelete}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
