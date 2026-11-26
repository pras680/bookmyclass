import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import type { Page } from "@playwright/test";
import { resetE2EData, moveBookingToPast, runCompletionJob } from "../support/db";
import { as } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

// One run through the whole product, UI only, coach + two students side by
// side: set up -> sell a package -> book lessons and a clinic -> approve ->
// reschedule -> session happens -> pay -> stringing -> cancel a clinic.
test.beforeAll(resetE2EData);
test.setTimeout(240_000);

async function approveAllPending(coach: Page, expected: number) {
  await refresh(coach, "Schedule");
  const approve = coach.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toHaveCount(expected); // wait for the data, not just the page
  for (let left = expected; left > 0; left--) {
    await approve.first().click();
    await expect(approve).toHaveCount(left - 1);
  }
}

test("Journey: a coach's season from setup to payment", async ({ open }) => {
  const coach = await open("coach");
  const s1 = await open("student1");
  const s2 = await open("student2");

  await test.step("coach sets their rate, PayNow number and video-call link", async () => {
    await gotoTab(coach, "Profile");
    await coach.getByLabel("Lesson rate ($ / hour)").fill("90");
    await coach.getByLabel(/PayNow/).fill("9123 4567");
    await coach.getByLabel("Video-call link").fill("https://meet.google.com/season-call");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();
  });

  await test.step("coach creates a package plan", async () => {
    await gotoTab(coach, "Payments");
    await coach.getByLabel("Name").fill("Season 4-Pack");
    await coach.getByLabel("Hours").fill("4");
    await coach.getByLabel("Price ($)").fill("320");
    await coach.getByRole("button", { name: "Add package plan" }).click();
    await expect(card(coach, "Season 4-Pack")).toBeVisible();
  });

  await test.step("coach creates a clinic with a new court", async () => {
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 3).click();
    await coach.getByRole("button", { name: "+ Add clinic" }).click();
    const dialog = coach.locator(".dialog");
    await dialog.getByLabel("Starts").fill("18:00");
    await dialog.getByLabel("Ends").fill("19:30");
    await dialog.getByLabel("Players").fill("2");
    await dialog.getByLabel("Price / player ($)").fill("40");
    await dialog.getByLabel("Court", { exact: true }).selectOption({ label: "+ Add a new court" });
    await dialog.getByLabel("Court name").fill("Season Court");
    await dialog.getByLabel("Venue").fill("Season Tennis Club");
    await dialog.getByRole("button", { name: "Create clinic" }).click();
    await expect(card(coach, "6:00 PM – 7:30 PM")).toContainText("0/2 spots");
  });

  await test.step("student 1 buys the package; coach confirms the payment", async () => {
    await refresh(s1, "Payments");
    await card(s1, "Season 4-Pack").getByRole("button", { name: "Purchase" }).click();
    const mine = s1.locator("h3", { hasText: "Your packages" }).locator("xpath=following-sibling::*[1]");
    await card(mine, "Season 4-Pack").getByRole("button", { name: "Already paid" }).click();
    await expect(card(mine, "Season 4-Pack").getByRole("button", { name: "Already paid" })).toHaveCount(0);
    await refresh(coach, "Payments");
    const payments = coach.locator("h3", { hasText: "Package payments" }).locator("xpath=following-sibling::*[1]");
    const confirm = card(payments, "Season 4-Pack").getByRole("button", { name: "Confirm payment received" });
    await confirm.click();
    await expect(confirm).toHaveCount(0);
    await refresh(s1, "Home");
    await expect(s1.locator(".card").filter({ hasText: "Package hours left" })).toContainText("4");
  });

  await test.step("student 1 books a lesson on the package", async () => {
    await gotoTab(s1, "Schedule");
    await dayChip(s1, 2).click();
    await hourSlot(s1, 9).click();
    await s1.getByLabel("Location").fill("Student One's condo");
    await s1.getByRole("button", { name: /Season 4-Pack/ }).click();
    await s1.getByRole("button", { name: "Request 1 session — free (package)" }).click();
    await expect(card(s1, "Student One's condo")).toContainText("Pending");
  });

  await test.step("student 2 sees that hour taken, books the next one and joins the clinic", async () => {
    await refresh(s2, "Schedule");
    await dayChip(s2, 2).click();
    await expect(hourSlot(s2, 9)).toContainText("Booked");
    await hourSlot(s2, 10).click();
    await s2.getByLabel("Location").fill("Student Two's court");
    await s2.getByRole("button", { name: "Request 1 session" }).click();
    await expect(card(s2, "Student Two's court")).toContainText("Pending");
    await dayChip(s2, 3).click();
    await expect(hourSlot(s2, 19)).toContainText("Booked"); // clinic overruns into 7 PM
    await card(s2, "6:00 PM – 7:30 PM").getByRole("button", { name: "Join" }).click();
    await expect(card(s2, "Group clinic · 6:00 PM")).toContainText("Pending");
  });

  await test.step("student 1 adds their child, books them into the clinic (now full) and waitlists themselves", async () => {
    await gotoTab(s1, "Profile");
    await s1.getByLabel("Name", { exact: true }).fill("Season Kid");
    await s1.getByRole("button", { name: "Add family member" }).click();
    await expect(s1.getByRole("button", { name: "Remove Season Kid" })).toBeVisible();
    await gotoTab(s1, "Schedule");
    await s1.getByLabel("Who's playing?").selectOption({ label: "Season Kid" });
    await dayChip(s1, 3).click();
    const clinic = card(s1, "6:00 PM – 7:30 PM");
    await clinic.getByRole("button", { name: "Join" }).click();
    await expect(clinic).toContainText("You're in");
    await s1.getByLabel("Who's playing?").selectOption({ label: "Me" });
    await clinic.getByRole("button", { name: "Join waitlist" }).click();
    await expect(clinic).toContainText("On waitlist");
  });

  await test.step("coach approves every request at the right prices", async () => {
    await refresh(coach, "Schedule");
    await expect(card(coach, "Student Two's court")).toContainText("$90");
    await expect(card(coach, "Student One's condo")).toContainText("$0");
    await expect(card(coach, "For Season Kid")).toContainText("6:00 PM");
    await dayChip(coach, 3).click();
    await expect(card(coach, "6:00 PM – 7:30 PM")).toContainText("1 waiting");
    await approveAllPending(coach, 4);
    await refresh(s2, "Schedule");
    await expect(card(s2, "Student Two's court")).toContainText("Confirmed");
    await expect(card(s2, "Student Two's court").getByRole("link", { name: "Join video call" })).toHaveAttribute(
      "href",
      "https://meet.google.com/season-call"
    );
    await expect(card(s2, "Group clinic · 6:00 PM")).toContainText("Confirmed");
  });

  await test.step("student 1 asks to move their lesson; the original stays until the coach approves", async () => {
    await refresh(s1, "Schedule");
    await card(s1, "Student One's condo").getByRole("button", { name: "Reschedule" }).click();
    const sheet = s1.getByRole("dialog", { name: "Move your lesson" });
    await dayChip(sheet, 4).click();
    await hourSlot(sheet, 11).click();
    await sheet.getByRole("button", { name: "Request new time" }).click();
    const original = card(s1, "Student One's condo");
    await expect(original).toContainText("Confirmed");
    await expect(original).toContainText(`New time requested: ${dateLabel(4)} · 11:00 AM`);

    await refresh(coach, "Schedule");
    await expect(card(coach, "Moving from")).toContainText("Reschedule");
    await approveAllPending(coach, 1);
    await refresh(s1, "Schedule");
    await expect(card(s1, "Private lesson · 11:00 AM").filter({ hasText: dateLabel(4) })).toContainText("Confirmed");
    await gotoTab(s1, "Home");
    await expect(s1.locator(".card").filter({ hasText: "Package hours left" })).toContainText("3");
  });

  await test.step("student 2's lesson happens and is completed", async () => {
    const { data } = await (await as("student2")).from("bookings").select("id, slot:slots(location_text)").eq("status", "confirmed");
    const lesson = (data as unknown as { id: string; slot: { location_text: string | null } }[]).find((b) => b.slot?.location_text === "Student Two's court")!;
    moveBookingToPast(lesson.id);
    runCompletionJob();
    const { data: done } = await (await as("student2")).from("bookings").select("status").eq("id", lesson.id).single();
    expect(done!.status).toBe("completed");
  });

  await test.step("student 2 pays by PayNow; coach confirms; earnings update", async () => {
    await refresh(s2, "Payments");
    await card(s2, "Coaching session · 10:00 AM").getByRole("button", { name: "Pay now" }).click();
    await expect(s2.locator(".dialog")).toContainText("$90");
    await s2.getByRole("button", { name: "I've paid — notify coach" }).click();
    await expect(card(s2, "Coaching session · 10:00 AM").getByRole("button", { name: "Already paid" })).toHaveCount(0);

    await refresh(coach, "Payments");
    const confirm = card(coach, "Coaching session · 10:00 AM").getByRole("button", { name: "Confirm payment received" });
    await confirm.click();
    await expect(confirm).toHaveCount(0); // saved before we navigate away
    await refresh(coach, "Home");
    await expect(coach.locator(".card").filter({ hasText: "Earnings" })).toContainText("Sessions $90 · Stringing $0 · Packages $320");
  });

  await test.step("student 2 sends a racket for stringing; coach works it", async () => {
    await gotoTab(s2, "Stringing");
    await s2.getByLabel("Racquet model").fill("Season racket");
    await s2.getByLabel("String type").fill("Season poly");
    await s2.getByRole("button", { name: "Submit request" }).click();
    await expect(card(s2, "Season racket")).toBeVisible();
    await refresh(coach, "Stringing");
    const job = card(coach, "Season racket");
    await job.getByRole("button", { name: "Mark in progress" }).click();
    await job.getByRole("button", { name: "Mark ready" }).click();
    await expect(job.getByRole("button", { name: "Mark picked up" })).toBeVisible();
  });

  await test.step("coach cancels the clinic; student 2's spot goes with it", async () => {
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 3).click();
    await card(coach, "6:00 PM – 7:30 PM").getByRole("button", { name: "Cancel clinic" }).click();
    await coach.getByRole("alertdialog", { name: "Cancel clinic" }).getByRole("button", { name: "Cancel clinic" }).click();
    await expect(card(coach, "6:00 PM – 7:30 PM")).toHaveCount(0);
    await refresh(s2, "Schedule");
    await expect(card(s2, "Group clinic · 6:00 PM")).toHaveCount(0);
    await refresh(s1, "Schedule");
    await expect(card(s1, "For Season Kid")).toHaveCount(0);
  });

  for (const page of [coach, s1, s2]) await expect(page.locator(".error-banner")).toHaveCount(0);
});
