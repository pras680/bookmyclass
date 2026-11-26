import { test, expect, gotoTab, card, refresh } from "../support/fixtures";
import type { Page } from "@playwright/test";
import { resetE2EData, moveBookingToPast } from "../support/db";
import { arrange } from "../support/api";
import { sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

/// A confirmed lesson that has already happened (yesterday) — payment is due.
async function pastLesson(role: "student1" | "student2", hour: number) {
  const b = await arrange.confirmedLesson(role, sgDate(5), hour, 1, `Pay court ${hour}`);
  moveBookingToPast(b.id);
  return b;
}

const sessionCard = (page: Page, hour: number) =>
  card(page, `Coaching session · ${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour >= 12 ? "PM" : "AM"}`);

test.describe("Feature: session payments (PayNow, manual confirmation)", () => {
  test("upcoming sessions aren't due yet", async ({ open }) => {
    await arrange.confirmedLesson("student1", sgDate(5), 20);
    const student = await open("student1");
    await gotoTab(student, "Payments");
    await expect(sessionCard(student, 20)).toHaveCount(0);
  });

  test("Pay now shows the coach's PayNow QR; 'I've paid' notifies the coach who confirms it", async ({ open }) => {
    await pastLesson("student1", 9);
    const student = await open("student1");
    await gotoTab(student, "Payments");
    const due = sessionCard(student, 9);
    await expect(due).toContainText("$80");
    await due.getByRole("button", { name: "Pay now" }).click();
    const qr = student.locator(".dialog");
    await expect(qr).toContainText("Pay E2E Coach");
    await expect(qr).toContainText("$80");
    await expect(qr.locator("canvas, svg, img").first()).toBeVisible();
    await qr.getByRole("button", { name: "I've paid — notify coach" }).click();
    await expect(due.getByRole("button", { name: "Already paid" })).toHaveCount(0);

    const coach = await open("coach");
    await gotoTab(coach, "Payments");
    const toConfirm = sessionCard(coach, 9);
    await expect(toConfirm).toContainText("Student marked paid");
    await toConfirm.getByRole("button", { name: "Confirm payment received" }).click();
    await expect(toConfirm.getByRole("button", { name: "Confirm payment received" })).toHaveCount(0);

    await refresh(student, "Payments");
    const completed = student.locator("h3", { hasText: "Completed" }).locator("xpath=following-sibling::*[1]");
    await expect(sessionCard(completed, 9)).toContainText("Paid");
  });

  test("'Already paid' skips the QR and goes straight to awaiting confirmation", async ({ open }) => {
    await pastLesson("student2", 10);
    const student = await open("student2");
    await gotoTab(student, "Payments");
    await sessionCard(student, 10).getByRole("button", { name: "Already paid" }).click();
    const coach = await open("coach");
    await gotoTab(coach, "Payments");
    await expect(sessionCard(coach, 10)).toContainText("Student marked paid");
  });

  test("'Class didn't happen' cancels the payment", async ({ open }) => {
    await pastLesson("student2", 11);
    const student = await open("student2");
    await gotoTab(student, "Payments");
    await sessionCard(student, 11).getByRole("button", { name: "Class didn't happen" }).click();
    const cancelled = student.locator("h3", { hasText: "Cancelled" }).locator("xpath=following-sibling::*[1]");
    await expect(sessionCard(cancelled, 11)).toBeVisible();
  });

  test("a coach without a PayNow number shows 'not set up' instead of a wrong QR", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    await coach.getByLabel(/PayNow/).fill("");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();

    await pastLesson("student1", 12);
    const student = await open("student1");
    await gotoTab(student, "Payments");
    await sessionCard(student, 12).getByRole("button", { name: "Pay now" }).click();
    await expect(student.locator(".dialog")).toContainText("hasn't added a PayNow number yet");
  });
});
