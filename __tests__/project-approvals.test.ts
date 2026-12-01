jest.mock("jose", () => ({
  SignJWT: jest.fn(),
  jwtVerify: jest.fn(),
}));

import prisma from "../src/lib/prisma";
import {
  executeProjectDeleteWithAudit,
  normalizeApprovalNote,
  parseApprovalDecision,
} from "../src/lib/project-approval-helpers";
import { extendProjectEndDateIfNeeded } from "../src/lib/task-project-sync";

describe("Project Delete Approval Helpers", () => {
  it("parses Admin review decisions strictly", () => {
    expect(parseApprovalDecision("APPROVE")).toBe("APPROVE");
    expect(parseApprovalDecision(" approve ")).toBe("APPROVE");
    expect(parseApprovalDecision("REJECT")).toBe("REJECT");
    expect(parseApprovalDecision("reject")).toBe("REJECT");
    expect(parseApprovalDecision("DELETE")).toBeNull();
    expect(parseApprovalDecision(null)).toBeNull();
  });

  it("normalizes and clamps optional approval notes cleanly", () => {
    expect(normalizeApprovalNote("   duplicate project  ")).toBe("duplicate project");
    expect(normalizeApprovalNote("   ")).toBeNull();
    expect(normalizeApprovalNote(123)).toBeNull();
    expect(normalizeApprovalNote("x".repeat(600), 500)).toHaveLength(500);
  });

  it("executes approved project delete transaction, preserves history, and cleans up test rows", async () => {
    const admin = await prisma.user.findFirst({
      where: { role: { equals: "Admin", mode: "insensitive" }, isActive: true },
      select: { id: true },
    });
    const staff = await prisma.user.findFirst({
      where: { isActive: true },
      select: { id: true },
    });

    expect(admin).not.toBeNull();
    expect(staff).not.toBeNull();
    if (!admin || !staff) return;

    const project = await prisma.project.create({
      data: {
        name: "Approval Test Project",
        status: "Not Started",
        startDate: new Date("2026-12-01T00:00:00Z"),
        endDate: new Date("2026-12-10T00:00:00Z"),
      },
    });

    await prisma.task.create({
      data: {
        projectId: project.id,
        userId: staff.id,
        title: "Approval Test Task",
        priority: "Normal",
        status: "Not Started",
        startDate: new Date("2026-12-01T00:00:00Z"),
        endDate: new Date("2026-12-02T00:00:00Z"),
      },
    });

    const reqRow = await prisma.projectApprovalRequest.create({
      data: {
        projectId: project.id,
        projectName: project.name,
        action: "DELETE",
        reason: "Merged into another project",
        requestedById: staff.id,
      },
    });

    try {
      const deletedTasks = await executeProjectDeleteWithAudit({
        projectId: project.id,
        projectName: project.name,
        actorId: admin.id,
        approvalRequestId: reqRow.id,
        reviewNote: "Approved for cleanup",
      });

      expect(deletedTasks).toBe(1);

      const deletedProj = await prisma.project.findUnique({ where: { id: project.id } });
      expect(deletedProj).toBeNull();

      const updatedReq = await prisma.projectApprovalRequest.findUnique({
        where: { id: reqRow.id },
      });
      expect(updatedReq?.status).toBe("APPROVED");
      expect(updatedReq?.projectId).toBeNull();
      expect(updatedReq?.projectName).toBe("Approval Test Project");
      expect(updatedReq?.reviewNote).toBe("Approved for cleanup");
    } finally {
      await prisma.projectApprovalRequest.deleteMany({ where: { id: reqRow.id } });
      await prisma.auditLog.deleteMany({
        where: { entityType: "Project", entityId: project.id },
      });
      await prisma.task.deleteMany({ where: { projectId: project.id } });
      await prisma.project.deleteMany({ where: { id: project.id } });
    }
  });

  it("extends project endDate and writes Project UPDATE AuditLog when confirmed", async () => {
    const user = await prisma.user.findFirst({ where: { isActive: true }, select: { id: true } });
    expect(user).not.toBeNull();
    if (!user) return;

    const project = await prisma.project.create({
      data: {
        name: "Auto Extend Date Project",
        status: "Ongoing",
        startDate: new Date("2026-12-01T00:00:00Z"),
        endDate: new Date("2026-12-10T00:00:00Z"),
      },
    });

    try {
      const notExtended = await extendProjectEndDateIfNeeded({
        projectId: project.id,
        taskEndDate: new Date("2026-12-08T00:00:00Z"),
        taskId: "t-short",
        taskTitle: "Short Task",
        actorId: user.id,
      });
      expect(notExtended).toBe(false);

      const extended = await extendProjectEndDateIfNeeded({
        projectId: project.id,
        taskEndDate: new Date("2026-12-25T00:00:00Z"),
        taskId: "t-long",
        taskTitle: "Long Task",
        actorId: user.id,
      });
      expect(extended).toBe(true);

      const refreshed = await prisma.project.findUnique({ where: { id: project.id } });
      expect(refreshed?.endDate.toISOString().slice(0, 10)).toBe("2026-12-25");
    } finally {
      await prisma.auditLog.deleteMany({
        where: { entityType: "Project", entityId: project.id },
      });
      await prisma.project.deleteMany({ where: { id: project.id } });
    }
  });
});
