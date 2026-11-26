import { test, expect, gotoTab, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";

test.beforeAll(resetE2EData);

test.describe("Module: profile", () => {
  test("student profile edits persist", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Profile");
    await student.getByLabel("Racquet").fill("Babolat Pure Drive");
    await student.getByLabel("Skill level").fill("Intermediate");
    await student.getByRole("button", { name: "Save changes" }).click();
    await expect(student.getByText("Saved!")).toBeVisible();
    await refresh(student, "Profile");
    await expect(student.getByLabel("Racquet")).toHaveValue("Babolat Pure Drive");
    await expect(student.getByText("Coached by E2E Coach")).toBeVisible();
  });

  test("coach sees their invite code", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    await expect(coach.locator(".invite-code")).toHaveText(/^COACH-[0-9A-F]{4}$/);
  });

  test("coach PayNow number is validated before saving", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    const paynow = coach.getByLabel(/PayNow/);
    await paynow.fill("12345");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Doesn't look like a valid SG mobile number")).toBeVisible();
    await paynow.fill("8123 4567");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();
    await refresh(coach, "Profile");
    await expect(coach.getByLabel(/PayNow/)).toHaveValue("+6581234567");
  });

  test("coach lesson rate must be a positive number", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Profile");
    const rate = coach.getByLabel("Lesson rate ($ / hour)");
    await rate.fill("lots");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Enter a number of dollars")).toBeVisible();
    await rate.fill("$90");
    await coach.getByRole("button", { name: "Save changes" }).click();
    await expect(coach.getByText("Saved!")).toBeVisible();
    await refresh(coach, "Profile");
    await expect(coach.getByLabel("Lesson rate ($ / hour)")).toHaveValue("90");
  });
});
