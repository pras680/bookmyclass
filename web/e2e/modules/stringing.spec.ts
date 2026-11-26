import { test, expect, gotoTab, card, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";

test.beforeAll(resetE2EData);

test.describe("Module: stringing", () => {
  test("student request -> coach works it through every status -> payment confirmed", async ({ open }) => {
    const student = await open("student1");
    await gotoTab(student, "Stringing");
    const submit = student.getByRole("button", { name: "Submit request" });
    await expect(submit).toBeDisabled();
    await student.getByLabel("Racquet model").fill("Wilson Blade 98");
    await student.getByLabel("String type").fill("Solinco Hyper-G");
    await student.getByLabel("Tension (lbs)").fill("53");
    await student.getByLabel("Notes").fill("e2e stringing");
    await submit.click();
    const mine = card(student, "Wilson Blade 98");
    await expect(mine).toContainText("Queued");

    const coach = await open("coach");
    await gotoTab(coach, "Stringing");
    const job = card(coach, "Wilson Blade 98");
    await expect(job).toContainText("E2E Student One");
    await job.getByRole("button", { name: "Mark in progress" }).click();
    await job.getByRole("button", { name: "Mark ready" }).click();
    await expect(job.getByRole("button", { name: "Mark picked up" })).toBeVisible();

    await refresh(student, "Stringing");
    await mine.getByRole("button", { name: "Mark as paid" }).click();
    await expect(mine.getByRole("button", { name: "Mark as paid" })).toHaveCount(0);

    await refresh(coach, "Stringing");
    await job.getByRole("button", { name: "Confirm payment received" }).click();
    await expect(job.getByRole("button", { name: "Confirm payment received" })).toHaveCount(0);
    await job.getByRole("button", { name: "Mark picked up" }).click();
    await expect(job.getByRole("button", { name: /^Mark / })).toHaveCount(0);
  });

  test("student can cancel an unpaid stringing payment", async ({ open }) => {
    const student = await open("student2");
    await gotoTab(student, "Stringing");
    await student.getByLabel("Racquet model").fill("Head Gravity MP");
    await student.getByLabel("String type").fill("RPM Blast");
    await student.getByRole("button", { name: "Submit request" }).click();
    const mine = card(student, "Head Gravity MP");
    await mine.getByRole("button", { name: "Cancel payment" }).click();
    await expect(mine.getByRole("button", { name: "Cancel payment" })).toHaveCount(0);
  });
});
