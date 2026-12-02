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
 * Atomically delete a project and all dependent records in strict FK order,
 * resolve related pending approval rows while preserving history, and write AuditLog.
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
    const projectTasks = await tx.task.findMany({
      where: { projectId },
      select: { id: true },
    });
    const taskIds = projectTasks.map((t) => t.id);

    if (taskIds.length > 0) {
      // Sever self-referencing task links both inside this project and from any external tasks
      await tx.task.updateMany({
        where: {
          OR: [{ projectId }, { parentId: { in: taskIds } }],
        },
        data: { parentId: null },
      });

      const comments = await tx.comment.findMany({
        where: { taskId: { in: taskIds } },
        select: { id: true },
      });
      const commentIds = comments.map((c) => c.id);
      if (commentIds.length > 0) {
        await tx.comment.updateMany({
          where: { replyToId: { in: commentIds } },
          data: { replyToId: null },
        });
        await tx.comment.deleteMany({
          where: { id: { in: commentIds } },
        });
      }

      await tx.commentReadStatus.deleteMany({
        where: { taskId: { in: taskIds } },
      });
      await tx.timeLog.deleteMany({
        where: { taskId: { in: taskIds } },
      });
      await tx.taskExecutor.deleteMany({
        where: { taskId: { in: taskIds } },
      });
    }

    const delTasks = await tx.task.deleteMany({
      where: { projectId },
    });

    await tx.projectMember.deleteMany({
      where: { projectId },
    });

    // Update approval history and detach projectId explicitly before deleting the project
    if (approvalRequestId) {
      await tx.projectApprovalRequest.update({
        where: { id: approvalRequestId },
        data: {
          status: "APPROVED",
          reviewedById: actorId,
          reviewNote: reviewNote ?? null,
          reviewedAt: new Date(),
          projectId: null,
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
          projectId: null,
        },
      });
    }

    await tx.projectApprovalRequest.updateMany({
      where: { projectId },
      data: { projectId: null },
    });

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
