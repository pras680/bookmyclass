import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import { resetE2EData, moveBookingIntoNext24h } from "../support/db";
import { arrange, rpc } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

/// A student's upcoming-session card for a lesson on `offset` at `time`.
const lessonCard = (page: Parameters<typeof card>[0], offset: number, time: string) =>
  card(page, `Private lesson · ${time}`).filter({ hasText: dateLabel(offset) });

test.describe("Feature: private lesson booking", () => {
  test("student requests a lesson; it shows as pending for both sides", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await dayChip(student, 2).click();
    await hourSlot(student, 9).click();
    await expect(hourSlot(student, 9)).toContainText("Selected");

    const request = student.getByRole("button", { name: /^Request 1 session/ });
    await expect(request).toBeDisabled(); // location required
    await student.getByLabel("Location").fill("E2E Condo Court");
    await request.click();
    await expect(student.getByText("your coach will review it")).toBeVisible();
    await expect(lessonCard(student, 2, "9:00 AM")).toContainText("Pending");

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    const pending = card(coach, "E2E Student One").filter({ hasText: dateLabel(2) });
    await expect(pending).toContainText("E2E Condo Court");
    await expect(pending).toContainText("$80");
  });

  test("coach approves -> the student sees it confirmed", async ({ open }) => {
    await arrange.lesson("student1", sgDate(2), 11, 1, "Approve court");
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await card(coach, "Approve court").getByRole("button", { name: "Approve" }).click();
    await expect(card(coach, "Approve court")).toHaveCount(0);

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await expect(lessonCard(student, 2, "11:00 AM")).toContainText("Confirmed");
  });

  test("coach declines -> the request disappears and the hour frees up", async ({ open }) => {
    await arrange.lesson("student1", sgDate(2), 13, 1, "Decline court");
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await card(coach, "Decline court").getByRole("button", { name: "Decline" }).click();
    await expect(card(coach, "Decline court")).toHaveCount(0);

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await expect(lessonCard(student, 2, "1:00 PM")).toHaveCount(0);
    await dayChip(student, 2).click();
    await expect(hourSlot(student, 13)).toContainText("Available");
  });

  test("student withdraws a pending request", async ({ open }) => {
    await arrange.lesson("student1", sgDate(2), 15);
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    const c = lessonCard(student, 2, "3:00 PM");
    await c.getByRole("button", { name: "Withdraw request" }).click();
    await expect(c).toHaveCount(0);
  });

  test("a classmate's booked hour shows as Booked (without revealing details)", async ({ open }) => {
    await arrange.lesson("student1", sgDate(3), 10, 2, "Private condo — not for classmates");
    const other = await open("student2");
    await gotoTab(other, "Schedule");
    await dayChip(other, 3).click();
    await expect(hourSlot(other, 10)).toContainText("Booked");
    await expect(hourSlot(other, 11)).toContainText("Booked");
    await expect(hourSlot(other, 10)).toBeDisabled();
    await expect(hourSlot(other, 12)).toContainText("Available");
    await expect(other.getByText("Private condo")).toHaveCount(0);
  });

  test("lesson price follows the coach's own hourly rate", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    await coach.getByLabel("Lesson rate ($ / hour)").fill("95");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();

    const b = await arrange.lesson("student2", sgDate(3), 15, 1, "Rate court");
    expect((b as unknown as { price: number }).price).toBe(95);
    await refresh(coach, "Schedule");
    await expect(card(coach, "Rate court")).toContainText("$95");

    await gotoTab(coach, "Profile");
    await coach.getByLabel("Lesson rate ($ / hour)").fill("");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();
  });

  test("a confirmed lesson inside 24h can't be cancelled or moved by the student", async ({ open }) => {
    const b = await arrange.confirmedLesson("student2", sgDate(4), 9, 1, "Soon court");
    moveBookingIntoNext24h(b.id);
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    const c = card(student, "Soon court");
    await expect(c).toContainText("Within 24h");
    await expect(c.getByRole("button", { name: /Cancel|Reschedule/ })).toHaveCount(0);
    await expect(rpc("student2", "cancel_booking", { p_booking_id: b.id })).rejects.toThrow(/within 24 hours/);
  });

  test("a confirmed lesson more than 24h out can be cancelled", async ({ open }) => {
    await arrange.confirmedLesson("student2", sgDate(4), 13, 1, "Cancel court");
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    const c = card(student, "Cancel court");
    await c.getByRole("button", { name: "Cancel booking" }).click();
    await expect(c).toHaveCount(0);
  });
});
