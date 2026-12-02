import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireActiveSession } from "@/lib/api-auth";
import { isAdminUser, logSettingsAudit } from "@/lib/settings-helpers";
import {
  executeProjectDeleteWithAudit,
  normalizeApprovalNote,
  parseApprovalDecision,
} from "@/lib/project-approval-helpers";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveSession();
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminUser(auth.user)) {
    return NextResponse.json(
      { error: "Forbidden. Only Admins can review project approval requests." },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const body = await req.json();
    const decision = parseApprovalDecision(body.decision);
    const reviewNote = normalizeApprovalNote(body.reviewNote);

    if (!decision) {
      return NextResponse.json(
        { error: "Invalid decision. Expected APPROVE or REJECT." },
        { status: 400 }
      );
    }

    const existing = await prisma.projectApprovalRequest.findUnique({
      where: { id },
      include: {
        project: { select: { id: true, name: true } },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "Approval request not found" }, { status: 404 });
    }
    if (existing.status !== "PENDING") {
      return NextResponse.json(
        { error: "This approval request has already been reviewed." },
        { status: 409 }
      );
    }

    if (decision === "APPROVE") {
      let deletedTaskCount = 0;
      if (existing.projectId && existing.project) {
        deletedTaskCount = await executeProjectDeleteWithAudit({
          projectId: existing.project.id,
          projectName: existing.project.name,
          actorId: auth.user.id,
          approvalRequestId: existing.id,
          reviewNote,
        });
      } else {
        await prisma.projectApprovalRequest.update({
          where: { id: existing.id },
          data: {
            status: "APPROVED",
            reviewedById: auth.user.id,
            reviewNote: reviewNote ?? "Project was already deleted",
            reviewedAt: new Date(),
          },
        });
      }

      if (existing.requestedById !== auth.user.id) {
        try {
          await prisma.notification.create({
            data: {
              userId: existing.requestedById,
              title: "Project Delete Approved",
              message: `${auth.user.name} approved deleting project "${existing.projectName}".`,
              type: "SYSTEM",
              link: "/projects?view=approvals",
            },
          });
        } catch (notifError) {
          console.warn("Approval notification skipped:", notifError);
        }
      }

      await logSettingsAudit({
        actorId: auth.user.id,
        entityType: "ProjectApprovalRequest",
        entityId: existing.id,
        action: "APPROVE",
        diffJson: {
          projectName: existing.projectName,
          deletedTaskCount,
          reviewNote,
        },
      });
    } else {
      await prisma.projectApprovalRequest.update({
        where: { id: existing.id },
        data: {
          status: "REJECTED",
          reviewedById: auth.user.id,
          reviewNote,
          reviewedAt: new Date(),
        },
      });

      if (existing.requestedById !== auth.user.id) {
        try {
          await prisma.notification.create({
            data: {
              userId: existing.requestedById,
              title: "Project Delete Rejected",
              message: `${auth.user.name} rejected deleting project "${existing.projectName}"${
                reviewNote ? ` (${reviewNote})` : ""
              }.`,
              type: "SYSTEM",
              link: "/projects?view=approvals",
            },
          });
        } catch (notifError) {
          console.warn("Rejection notification skipped:", notifError);
        }
      }

      await logSettingsAudit({
        actorId: auth.user.id,
        entityType: "ProjectApprovalRequest",
        entityId: existing.id,
        action: "REJECT",
        diffJson: {
          projectName: existing.projectName,
          reviewNote,
        },
      });
    }

    const updated = await prisma.projectApprovalRequest.findUnique({
      where: { id },
      include: {
        requestedBy: { select: { id: true, name: true, email: true, photo: true, jobDesk: true } },
        reviewedBy: { select: { id: true, name: true, email: true } },
        project: {
          select: {
            id: true,
            name: true,
            status: true,
            _count: { select: { tasks: true } },
          },
        },
      },
    });

    return NextResponse.json(updated);
  } catch (error) {
    console.error("Failed to review project approval request:", error);
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code || "")
        : "";
    return NextResponse.json(
      {
        error: code
          ? `Failed to review approval request (${code})`
          : "Failed to review approval request",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveSession();
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const existing = await prisma.projectApprovalRequest.findUnique({
      where: { id },
      select: { id: true, status: true, requestedById: true, projectName: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "Approval request not found" }, { status: 404 });
    }
    if (existing.status !== "PENDING") {
      return NextResponse.json(
        { error: "Only pending requests can be cancelled." },
        { status: 409 }
      );
    }
    if (!isAdminUser(auth.user) && existing.requestedById !== auth.user.id) {
      return NextResponse.json(
        { error: "Forbidden. You can only cancel your own pending request." },
        { status: 403 }
      );
    }

    await prisma.projectApprovalRequest.delete({ where: { id } });

    await logSettingsAudit({
      actorId: auth.user.id,
      entityType: "ProjectApprovalRequest",
      entityId: id,
      action: "CANCEL",
      diffJson: { projectName: existing.projectName },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to cancel project approval request:", error);
    return NextResponse.json(
      { error: "Failed to cancel approval request" },
      { status: 500 }
    );
  }
}
