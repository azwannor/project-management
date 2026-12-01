import prisma from "@/lib/prisma";
import { logSettingsAudit } from "@/lib/settings-helpers";

export type ApprovalDecision = "APPROVE" | "REJECT";

/**
 * Normalize optional approval reason or review note, clamping length safely.
 */
export function normalizeApprovalNote(raw: unknown, maxLength = 500): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

/**
 * Parse and validate an Admin review decision payload value.
 */
export function parseApprovalDecision(raw: unknown): ApprovalDecision | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "APPROVE" || upper === "REJECT") return upper;
  return null;
}

/**
 * Atomically delete a project and all its tasks, resolve related pending approval rows,
 * and write a Project DELETE entry to AuditLog.
 */
export async function executeProjectDeleteWithAudit(params: {
  projectId: string;
  projectName: string;
  actorId: string;
  approvalRequestId?: string;
  reviewNote?: string | null;
}): Promise<number> {
  const { projectId, projectName, actorId, approvalRequestId, reviewNote } = params;

  const deletedTaskCount = await prisma.$transaction(async (tx) => {
    // Clear parentId links within the project first, then remove project tasks cleanly
    await tx.task.updateMany({
      where: { projectId },
      data: { parentId: null },
    });
    const delTasks = await tx.task.deleteMany({
      where: { projectId },
    });

    if (approvalRequestId) {
      await tx.projectApprovalRequest.update({
        where: { id: approvalRequestId },
        data: {
          status: "APPROVED",
          reviewedById: actorId,
          reviewNote: reviewNote ?? null,
          reviewedAt: new Date(),
        },
      });
    } else {
      await tx.projectApprovalRequest.updateMany({
        where: { projectId, action: "DELETE", status: "PENDING" },
        data: {
          status: "APPROVED",
          reviewedById: actorId,
          reviewNote: reviewNote ?? "Deleted directly by Admin",
          reviewedAt: new Date(),
        },
      });
    }

    await tx.project.delete({ where: { id: projectId } });
    return delTasks.count;
  });

  await logSettingsAudit({
    actorId,
    entityType: "Project",
    entityId: projectId,
    action: "DELETE",
    diffJson: {
      name: projectName,
      deletedTaskCount,
      ...(approvalRequestId ? { approvalRequestId } : {}),
    },
  });

  return deletedTaskCount;
}
