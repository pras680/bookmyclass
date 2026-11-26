import { test, expect, gotoTab, dayChip, hourSlot, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";

test.beforeAll(resetE2EData);

test.describe("Module: coach availability", () => {
  test("blocking an hour makes it unavailable to students; reopening frees it", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 3).click();
    await hourSlot(coach, 10).click();
    await expect(hourSlot(coach, 10)).toContainText("Blocked");

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await dayChip(student, 3).click();
    await expect(hourSlot(student, 10)).toContainText("Unavailable");
    await expect(hourSlot(student, 10)).toBeDisabled();
    await expect(hourSlot(student, 11)).toContainText("Available");

    await hourSlot(coach, 10).click();
    await expect(hourSlot(coach, 10)).toContainText("Open");
    await refresh(student, "Schedule");
    await dayChip(student, 3).click();
    await expect(hourSlot(student, 10)).toContainText("Available");
  });

  test("Block full day blocks every open hour", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 4).click();
    await coach.getByRole("button", { name: "Block full day" }).click();
    await expect(coach.getByText("Full day blocked.")).toBeVisible();
    for (const hour of [8, 12, 21]) await expect(hourSlot(coach, hour)).toContainText("Blocked");
  });

  test("past hours today can't be toggled", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 0).click();
    const sgHour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Singapore" }).format(new Date()));
    test.skip(sgHour <= 8, "nothing has passed yet today");
    await expect(hourSlot(coach, 8)).toContainText("Past");
    await expect(hourSlot(coach, 8)).toBeDisabled();
  });
});
