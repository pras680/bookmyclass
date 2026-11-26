import { test, expect, gotoTab, dayChip, hourSlot, card } from "../support/fixtures";
import { resetE2EData, sql } from "../support/db";
import { as } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

const weekdayOf = (offset: number) => {
  const [y, m, d] = sgDate(offset).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short" });
};

test.describe("Feature: weekly recurring bookings", () => {
  test("a contiguous pick becomes one multi-hour lesson, and 'Repeat every…' creates a weekly rule", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await dayChip(student, 2).click();
    await hourSlot(student, 9).click();
    await hourSlot(student, 10).click();
    await student.getByLabel("Location").fill("Weekly court");
    await student.getByLabel(`Repeat every ${weekdayOf(2)}`).check();
    await expect(student.getByText("requested automatically two weeks ahead")).toBeVisible();
    await student.getByRole("button", { name: "Request 1 session" }).click();
    await expect(student.getByText(`It'll repeat every ${weekdayOf(2)}`)).toBeVisible();

    await expect(card(student, "Private lesson · 9:00 AM").filter({ hasText: dateLabel(2) })).toContainText("Pending");
    const rule = card(student, `Every ${weekdayOf(2)} · 9:00 AM – 11:00 AM`);
    await expect(rule).toContainText("Weekly court");
  });

  test("the daily job turns the rule into a pending lesson two weeks out", async () => {
    sql("select public.materialize_recurring_bookings();");
    const { data } = await (await as("student1"))
      .from("bookings")
      .select("status, slot:slots(date, start_time, end_time)")
      .eq("status", "pending");
    const dates = (data as unknown as { slot: { date: string; start_time: string; end_time: string } }[]).map((b) => b.slot);
    const twoWeeksOut = dates.find((s) => s.start_time === "09:00:00" && s.date >= sgDate(14) && s.date <= sgDate(20));
    expect(twoWeeksOut).toMatchObject({ end_time: "11:00:00" });
  });

  test("stopping a weekly booking removes the rule", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    const rule = card(student, `Every ${weekdayOf(2)} · 9:00 AM – 11:00 AM`);
    await rule.getByRole("button", { name: "Stop repeating" }).click();
    await expect(rule).toHaveCount(0);
    await expect(student.getByRole("heading", { name: "Weekly bookings" })).toHaveCount(0);
  });

  test("non-contiguous picks become separate lessons", async ({ open }) => {
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await dayChip(student, 3).click();
    await hourSlot(student, 13).click();
    await hourSlot(student, 15).click();
    await student.getByLabel("Location").fill("Split court");
    await student.getByRole("button", { name: "Request 2 sessions" }).click();
    await expect(card(student, "Private lesson · 1:00 PM").filter({ hasText: "Split court" })).toBeVisible();
    await expect(card(student, "Private lesson · 3:00 PM").filter({ hasText: "Split court" })).toBeVisible();
  });
});
