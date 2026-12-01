import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireActiveSession } from "@/lib/api-auth";
import { logSettingsAudit } from "@/lib/settings-helpers";
import { normalizeApprovalNote } from "@/lib/project-approval-helpers";

export async function GET() {
  const auth = await requireActiveSession();
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const requests = await prisma.projectApprovalRequest.findMany({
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
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
    });

    return NextResponse.json(requests);
  } catch (error) {
    console.error("Failed to fetch project approval requests:", error);
    return NextResponse.json(
      { error: "Failed to fetch project approval requests" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const auth = await requireActiveSession();
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
    const reason = normalizeApprovalNote(body.reason);

    if (!projectId) {
      return NextResponse.json({ error: "projectId is required" }, { status: 400 });
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const existingPending = await prisma.projectApprovalRequest.findFirst({
      where: { projectId, action: "DELETE", status: "PENDING" },
      select: { id: true },
    });
    if (existingPending) {
      return NextResponse.json(
        { error: "A pending delete approval request already exists for this project" },
        { status: 409 }
      );
    }

    const created = await prisma.projectApprovalRequest.create({
      data: {
        projectId: project.id,
        projectName: project.name,
        action: "DELETE",
        reason,
        status: "PENDING",
        requestedById: auth.user.id,
      },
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

    // Notify all active Admins in-app so the approval queue surfaces immediately
    const adminUsers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { equals: "Admin", mode: "insensitive" },
        id: { not: auth.user.id },
      },
      select: { id: true },
    });

    if (adminUsers.length > 0) {
      await prisma.notification.createMany({
        data: adminUsers.map((admin) => ({
          userId: admin.id,
          title: "Project Delete Approval Request",
          message: `${auth.user.name} requested approval to delete project "${project.name}"${
            reason ? ` (${reason})` : ""
          }.`,
          type: "SYSTEM",
          link: "/projects?view=approvals",
        })),
      });
    }

    await logSettingsAudit({
      actorId: auth.user.id,
      entityType: "ProjectApprovalRequest",
      entityId: created.id,
      action: "CREATE",
      diffJson: {
        projectId: project.id,
        projectName: project.name,
        requestAction: "DELETE",
        reason,
      },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error("Failed to create project approval request:", error);
    return NextResponse.json(
      { error: "Failed to submit delete approval request" },
      { status: 500 }
    );
  }
}
