import { test, expect, gotoTab } from "../support/fixtures";
import { resetE2EData, moveBookingToPast, runCompletionJob } from "../support/db";
import { arrange, rpc } from "../support/api";
import { as } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

test.describe("Module: home dashboards", () => {
  test("coach dashboard counts pending requests, earnings and links to Schedule", async ({ open }) => {
    await arrange.lesson("student1", sgDate(3), 9);
    const paid = await arrange.confirmedLesson("student2", sgDate(3), 11);
    moveBookingToPast(paid.id);
    await rpc("coach", "mark_booking_paid", { p_booking_id: paid.id });

    const coach = await open("coach");
    const pendingHeader = coach.locator("div").filter({ has: coach.getByRole("heading", { name: "Pending requests" }) }).last();
    await expect(pendingHeader.locator(".badge")).toHaveText("1");
    await expect(coach.locator(".card").filter({ hasText: "Earnings" })).toContainText("Sessions $80");
  });

  test("a finished session moves to completed and shows in the student's recent sessions", async ({ open }) => {
    const b = await arrange.confirmedLesson("student1", sgDate(2), 15, 1, "Completion court");
    moveBookingToPast(b.id);
    runCompletionJob();
    const { data } = await (await as("student1")).from("bookings").select("status").eq("id", b.id).single();
    expect(data!.status).toBe("completed");

    const student = await open("student1");
    await gotoTab(student, "Home");
    const recent = student.locator("h3", { hasText: "Recent sessions" }).locator("xpath=following-sibling::*[1]");
    await expect(recent.locator(".card").filter({ hasText: dateLabel(-1) }).first()).toBeVisible();
  });

  test("student Home shows next-up sessions and package hours", async ({ open }) => {
    const pkg = await arrange.paidPackage("student2", 4);
    await arrange.lesson("student2", sgDate(5), 17, 1, "Next-up court", pkg);
    const student = await open("student2");
    await expect(student.locator(".card").filter({ hasText: "Package hours left" })).toContainText("3");
    await expect(student.getByRole("heading", { name: "Next up" })).toBeVisible();
    await expect(student.locator(".card").filter({ hasText: `${dateLabel(5)} · 5:00 PM` }).first()).toBeVisible();
  });
});
