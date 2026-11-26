import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import type { Page } from "@playwright/test";
import { resetE2EData, moveBookingIntoNext24h } from "../support/db";
import { arrange, as, rpc } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

const sheet = (page: Page) => page.getByRole("dialog", { name: "Move your lesson" });

/// Opens the reschedule sheet from the card matching `cardText` and asks for `hour` on day `offset`.
async function requestNewTime(page: Page, cardText: string, offset: number, hour: number, buttonName = "Reschedule") {
  await gotoTab(page, "Schedule");
  await card(page, cardText).getByRole("button", { name: buttonName }).click();
  const s = sheet(page);
  await expect(s).toBeVisible();
  await dayChip(s, offset).click();
  await hourSlot(s, hour).click();
  return s;
}

test.describe("Feature: reschedule (request, original kept until the coach decides)", () => {
  test("approve: the lesson moves to the new time", async ({ open }) => {
    await arrange.confirmedLesson("student1", sgDate(3), 9, 1, "Move-approve court");
    const student = await open("student1");
    const s = await requestNewTime(student, "Move-approve court", 4, 14);
    await expect(s).toContainText("Your current booking stays in place");
    await s.getByRole("button", { name: "Request new time" }).click();
    await expect(s).toHaveCount(0);

    const original = card(student, "Move-approve court").filter({ hasText: dateLabel(3) });
    await expect(original).toContainText("Confirmed");
    await expect(original).toContainText(`New time requested: ${dateLabel(4)} · 2:00 PM`);

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    const request = card(coach, "Move-approve court").filter({ hasText: "Reschedule" });
    await expect(request).toContainText(`Moving from ${dateLabel(3)} · 9:00 AM`);
    await request.getByRole("button", { name: "Approve" }).click();

    await refresh(student, "Schedule");
    await expect(card(student, "Private lesson · 2:00 PM").filter({ hasText: dateLabel(4) })).toContainText("Confirmed");
    await expect(card(student, "Private lesson · 9:00 AM").filter({ hasText: dateLabel(3) })).toHaveCount(0);
  });

  test("decline -> keep: the original stays booked", async ({ open }) => {
    const b = await arrange.confirmedLesson("student1", sgDate(3), 11, 1, "Move-keep court");
    const req = await rpc<{ id: string }>("student1", "reschedule_booking", {
      p_booking_id: b.id, p_date: sgDate(5), p_start_hour: 10, p_num_hours: 1, p_location_text: null,
    });
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await card(coach, "Move-keep court").filter({ hasText: "Reschedule" }).getByRole("button", { name: "Decline" }).click();
    await expect(card(coach, "Move-keep court")).toHaveCount(0);

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    const original = card(student, "Move-keep court");
    await expect(original).toContainText("couldn't do the new time");
    await original.getByRole("button", { name: "Keep this booking" }).click();
    await expect(original).not.toContainText("couldn't do the new time");
    await expect(original).toContainText("Confirmed");
    expect(req.id).toBeTruthy();
  });

  test("decline -> cancel: allowed even inside 24h", async ({ open }) => {
    const b = await arrange.confirmedLesson("student2", sgDate(3), 13, 1, "Move-cancel court");
    const req = await rpc<{ id: string }>("student2", "reschedule_booking", {
      p_booking_id: b.id, p_date: sgDate(5), p_start_hour: 12, p_num_hours: 1, p_location_text: null,
    });
    await rpc("coach", "reject_booking", { p_booking_id: req.id });
    moveBookingIntoNext24h(b.id);

    const student = await open("student2");
    await gotoTab(student, "Schedule");
    const original = card(student, "Move-cancel court");
    await original.getByRole("button", { name: "Cancel booking" }).click();
    await expect(original).toHaveCount(0);
  });

  test("withdrawing a request leaves the original untouched", async ({ open }) => {
    await arrange.confirmedLesson("student1", sgDate(3), 15, 1, "Move-withdraw court");
    const student = await open("student1");
    const s = await requestNewTime(student, "Move-withdraw court", 5, 16);
    await s.getByRole("button", { name: "Request new time" }).click();
    const original = card(student, "Move-withdraw court");
    await original.getByRole("button", { name: "Withdraw request" }).click();
    await expect(original).not.toContainText("New time requested");
    await expect(original).toContainText("Confirmed");
    await expect(original.getByRole("button", { name: "Reschedule" })).toBeVisible();
  });

  test("the sheet treats the lesson's own hour as free and refuses an unchanged time", async ({ open }) => {
    await arrange.confirmedLesson("student2", sgDate(4), 9, 1, "Move-extend court");
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await card(student, "Move-extend court").getByRole("button", { name: "Reschedule" }).click();
    const s = sheet(student);
    await expect(hourSlot(s, 9)).toContainText("Keep");
    await expect(s.getByRole("button", { name: "Request new time" })).toBeDisabled();
    await hourSlot(s, 10).click(); // extend 9-10 -> 9-11
    await expect(s).toContainText(`${dateLabel(4)} · 9:00 AM – 11:00 AM`);
    await expect(s).toContainText("2 hrs × $80 / hr");
    await s.getByRole("button", { name: "Request new time" }).click();
    await expect(card(student, "Move-extend court")).toContainText("9:00 AM – 11:00 AM");
  });

  test("a pending (unapproved) request is moved directly", async ({ open }) => {
    await arrange.lesson("student1", sgDate(4), 17, 1, "Move-pending court");
    const student = await open("student1");
    const s = await requestNewTime(student, "Move-pending court", 5, 18);
    await expect(s).toContainText("This replaces your pending request");
    await s.getByRole("button", { name: "Move request" }).click();
    await expect(card(student, "Private lesson · 6:00 PM").filter({ hasText: dateLabel(5) })).toContainText("Pending");
    await expect(card(student, "Private lesson · 5:00 PM").filter({ hasText: dateLabel(4) })).toHaveCount(0);
  });

  test("a package-funded lesson stays on the package", async ({ open }) => {
    const pkg = await arrange.paidPackage("student2", 4);
    await arrange.confirmedLesson("student2", sgDate(3), 19, 1, "Move-package court", pkg);
    const student = await open("student2");
    const s = await requestNewTime(student, "Move-package court", 4, 19);
    await expect(s).toContainText("Still paid from your E2E 4-Pack");
    await s.getByRole("button", { name: "Request new time" }).click();
    await expect(s).toHaveCount(0);

    const { data } = await (await as("student2")).from("student_packages").select("remaining_hours").eq("id", pkg).single();
    expect(data!.remaining_hours).toBe(2); // original holds 1, request holds 1
    const reqs = await (await as("student2"))
      .from("bookings")
      .select("id, price, package_id")
      .not("rescheduled_from", "is", null)
      .eq("status", "pending")
      .eq("package_id", pkg);
    expect(reqs.data).toHaveLength(1);
    expect(reqs.data![0]).toMatchObject({ price: 0, package_id: pkg });
    await rpc("coach", "approve_booking", { p_booking_id: reqs.data![0].id });
    const after = await (await as("student2")).from("student_packages").select("remaining_hours").eq("id", pkg).single();
    expect(after.data!.remaining_hours).toBe(3); // original's hour refunded
  });

  test("no Reschedule inside 24h", async ({ open }) => {
    const b = await arrange.confirmedLesson("student1", sgDate(6), 9, 1, "Move-late court");
    moveBookingIntoNext24h(b.id);
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await expect(card(student, "Move-late court").getByRole("button", { name: "Reschedule" })).toHaveCount(0);
  });
});
