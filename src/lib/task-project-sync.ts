import prisma from "@/lib/prisma";
import { doesTaskExtendProjectEndDate } from "@/lib/project-helpers";
import { logSettingsAudit } from "@/lib/settings-helpers";

/**
 * Extend the parent project's endDate when a task's endDate exceeds it and auto-extend is confirmed.
 * Returns true when the project endDate was updated.
 */
export async function extendProjectEndDateIfNeeded(params: {
  projectId: string | null | undefined;
  taskEndDate: Date;
  taskId: string;
  taskTitle: string;
  actorId: string;
}): Promise<boolean> {
  const { projectId, taskEndDate, taskId, taskTitle, actorId } = params;
  if (!projectId) return false;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, endDate: true },
  });
  if (!project) return false;

  if (!doesTaskExtendProjectEndDate(taskEndDate, project.endDate)) {
    return false;
  }

  await prisma.project.update({
    where: { id: projectId },
    data: { endDate: taskEndDate },
  });

  await logSettingsAudit({
    actorId,
    entityType: "Project",
    entityId: projectId,
    action: "UPDATE",
    diffJson: {
      name: project.name,
      autoExtendedFromTaskId: taskId,
      autoExtendedFromTaskTitle: taskTitle,
      prevEndDate: project.endDate.toISOString(),
      nextEndDate: taskEndDate.toISOString(),
    },
  });

  return true;
}
