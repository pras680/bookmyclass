import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";
import { arrange } from "../support/api";
import { sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

test.describe("Feature: booking for a family member", () => {
  test("student adds a child, books a lesson for them; the coach sees who it's for", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Profile");
    await student.getByLabel("Name", { exact: true }).fill("Ava E2E");
    await student.getByRole("button", { name: "Add family member" }).click();
    await expect(student.getByRole("button", { name: "Remove Ava E2E" })).toBeVisible();

    await gotoTab(student, "Schedule");
    await dayChip(student, 2).click();
    await hourSlot(student, 16).click();
    await student.getByLabel("Location").fill("Junior court");
    await student.getByLabel("Who's playing?").selectOption({ label: "Ava E2E" });
    await student.getByRole("button", { name: "Request 1 session" }).click();
    await expect(card(student, "Junior court")).toContainText("For Ava E2E");

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await expect(card(coach, "Junior court")).toContainText("For Ava E2E");
  });

  test("a family member with bookings can't be removed", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Profile");
    await student.getByRole("button", { name: "Remove Ava E2E" }).click();
    await expect(student.locator(".error-banner")).toContainText("has bookings");
    await expect(student.getByRole("button", { name: "Remove Ava E2E" })).toBeVisible();
  });

  test("a family member without bookings can be removed", async ({ open }) => {
    const student = await open("student2");
    await gotoTab(student, "Profile");
    await student.getByLabel("Name", { exact: true }).fill("Temp Kid");
    await student.getByRole("button", { name: "Add family member" }).click();
    await student.getByRole("button", { name: "Remove Temp Kid" }).click();
    await expect(student.getByRole("button", { name: "Remove Temp Kid" })).toHaveCount(0);
  });
});

test.describe("Feature: coach courts", () => {
  test("add, rename and remove a court", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    await coach.getByLabel("Court name").fill("E2E Court X");
    await coach.getByLabel("Venue").fill("E2E Club");
    await coach.getByRole("button", { name: "Add court" }).click();
    await expect(coach.getByRole("button", { name: "Edit E2E Court X" })).toBeVisible();

    await coach.getByRole("button", { name: "Edit E2E Court X" }).click();
    await coach.getByLabel("Rename E2E Court X").fill("E2E Court Y");
    await coach.getByRole("button", { name: "Save court" }).click();
    await expect(coach.getByRole("button", { name: "Edit E2E Court Y" })).toBeVisible();

    await coach.getByRole("button", { name: "Remove E2E Court Y" }).click();
    await expect(coach.getByRole("button", { name: "Edit E2E Court Y" })).toHaveCount(0);
  });

  test("a court used by a clinic can't be removed", async ({ open }) => {
    const courtId = await arrange.court("E2E Busy Court", "E2E Club");
    await arrange.clinic(sgDate(5), "08:00", "09:00", 4, 30, courtId);
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    await coach.getByRole("button", { name: "Remove E2E Busy Court" }).click();
    await expect(coach.locator(".error-banner")).toContainText("used by clinics");
  });
});

test.describe("Feature: video-call links", () => {
  test("coach's link is validated, added to new lessons, and shown to the student", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    const link = coach.getByLabel("Video-call link");
    await link.fill("meet.google.com/abc");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Use a full https:// link")).toBeVisible();
    await link.fill("https://meet.google.com/e2e-test-call");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();

    await arrange.lesson("student2", sgDate(6), 9, 1, "Online lesson");
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    const call = card(student, "Online lesson").getByRole("link", { name: "Join video call" });
    await expect(call).toHaveAttribute("href", "https://meet.google.com/e2e-test-call");

    await refresh(coach, "Profile");
    await coach.getByLabel("Video-call link").fill("");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();
  });
});
