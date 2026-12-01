import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, access, dispatchTasksCompleted, revalidatePath } = vi.hoisted(() => ({
  prisma: { task: { updateManyAndReturn: vi.fn() } },
  // A rep by default: only their own to-dos. A manager can assign.
  access: { canAssign: false },
  dispatchTasksCompleted: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: async () => ({ id: "w1" }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ canAssign: access.canAssign, canViewAll: access.canAssign, userId: "u1", where: {} }) }));
vi.mock("@/lib/permissions", () => ({ currentUserWithRole: async () => ({ id: "u1", name: "Ana Diaz" }) }));
vi.mock("@/lib/task-notify", () => ({ notifyTasksAssigned: vi.fn() }));
vi.mock("@/lib/webhook-events", () => ({ dispatchLeadsUpdated: vi.fn(), dispatchMeetingsBooked: vi.fn(), dispatchTasksCompleted }));

import { setTasksDone } from "./task-actions";

describe("Marking several to-dos done at once", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.canAssign = false;
    prisma.task.updateManyAndReturn.mockResolvedValue([
      { id: "t1", leadId: "L1" },
      { id: "t2", leadId: null },
      { id: "t3", leadId: "L1" },
    ]);
  });

  it("lets a rep close only their own open to-dos in this workspace, in one statement", async () => {
    expect(await setTasksDone(["t1", "t2", "t3"])).toEqual({ done: 3 });
    expect(prisma.task.updateManyAndReturn).toHaveBeenCalledTimes(1);
    const args = prisma.task.updateManyAndReturn.mock.calls[0][0];
    expect(args.where).toEqual({ id: { in: ["t1", "t2", "t3"] }, workspaceId: "w1", status: "open", assigneeId: "u1" });
    // The same as setTaskStatus sets for done.
    expect(args.data).toEqual({ status: "done", completedAt: expect.any(Date) });
    expect(args.select).toEqual({ id: true, leadId: true });
  });

  it("lets a manager close anyone's", async () => {
    access.canAssign = true;
    await setTasksDone(["t1"]);
    expect(prisma.task.updateManyAndReturn.mock.calls[0][0].where).toEqual({ id: { in: ["t1"] }, workspaceId: "w1", status: "open" });
  });

  it("tells the webhooks and refreshes the pages for the ones it actually changed", async () => {
    // t9 is someone else's (or done already): the statement leaves it out.
    prisma.task.updateManyAndReturn.mockResolvedValue([{ id: "t1", leadId: "L1" }]);
    expect(await setTasksDone(["t1", "t9"])).toEqual({ done: 1 });
    expect(dispatchTasksCompleted).toHaveBeenCalledWith("w1", ["t1"], { userId: "u1" });
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual(["/leads/L1", "/dashboard", "/today"]);
  });

  it("refreshes each lead's page once", async () => {
    await setTasksDone(["t1", "t2", "t3"]);
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual(["/leads/L1", "/dashboard", "/today"]);
  });

  it("does nothing when none of them could be changed", async () => {
    prisma.task.updateManyAndReturn.mockResolvedValue([]);
    expect(await setTasksDone(["t9"])).toEqual({ done: 0 });
    expect(dispatchTasksCompleted).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("takes each id once and ignores anything that isn't one", async () => {
    await setTasksDone(["t1", "t1", "", 7, null, "t2"] as unknown as string[]);
    expect(prisma.task.updateManyAndReturn.mock.calls[0][0].where.id).toEqual({ in: ["t1", "t2"] });
    expect(await setTasksDone([])).toEqual({ done: 0 });
    expect(await setTasksDone("t1" as unknown as string[]).catch((e: Error) => e.message)).toBe("Pick the to-dos to mark done");
    expect(prisma.task.updateManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it("takes at most 100 at a time", async () => {
    const many = Array.from({ length: 101 }, (_, i) => `t${i}`);
    await expect(setTasksDone(many)).rejects.toThrow("Mark up to 100 to-dos done at a time");
    expect(prisma.task.updateManyAndReturn).not.toHaveBeenCalled();
    prisma.task.updateManyAndReturn.mockResolvedValue([]);
    await setTasksDone(many.slice(0, 100));
    expect(prisma.task.updateManyAndReturn.mock.calls[0][0].where.id.in).toHaveLength(100);
  });
});
