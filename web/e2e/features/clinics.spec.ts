import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";
import { arrange, as, rpc } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

test.describe("Feature: group clinics", () => {
  test("coach creates a clinic (adding a court inline) and students can join it", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 3).click();
    await coach.getByRole("button", { name: "+ Add clinic" }).click();
    const dialog = coach.locator(".dialog");
    await dialog.getByLabel("Starts").fill("18:00");
    await dialog.getByLabel("Ends").fill("19:30");
    await dialog.getByLabel("Players").fill("4");
    await dialog.getByLabel("Price / player ($)").fill("30");
    await dialog.getByLabel("Court", { exact: true }).selectOption({ label: "+ Add a new court" });
    await dialog.getByLabel("Court name").fill("E2E Court 1");
    await dialog.getByLabel("Venue").fill("E2E Tennis Centre");
    await dialog.getByRole("button", { name: "Create clinic" }).click();
    await expect(dialog).toHaveCount(0);
    const clinic = card(coach, "6:00 PM – 7:30 PM");
    await expect(clinic).toContainText("0/4 spots");
    await expect(clinic).toContainText("E2E Court 1");

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await dayChip(student, 3).click();
    const offered = card(student, "6:00 PM – 7:30 PM");
    await offered.getByRole("button", { name: "Join" }).click();
    await expect(card(student, "Group clinic · 6:00 PM").filter({ hasText: dateLabel(3) })).toContainText("Pending");
    await refresh(coach, "Schedule");
    await dayChip(coach, 3).click();
    await expect(clinic).toContainText("1/4 spots");
  });

  test("clinic validation: end after start, at least 2 players", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 5).click();
    await coach.getByRole("button", { name: "+ Add clinic" }).click();
    const dialog = coach.locator(".dialog");
    await dialog.getByLabel("Starts").fill("10:00");
    await dialog.getByLabel("Ends").fill("09:00");
    await dialog.getByRole("button", { name: "Create clinic" }).click();
    await expect(dialog.getByText("End time must be after the start time.")).toBeVisible();
    await dialog.getByLabel("Ends").fill("11:00");
    await dialog.getByLabel("Players").fill("1");
    await dialog.getByRole("button", { name: "Create clinic" }).click();
    await expect(dialog.getByText("at least 2 players")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  test("a clinic's hours (including a half-hour overrun) are closed to private lessons", async ({ open }) => {
    await arrange.clinic(sgDate(4), "16:00", "17:30");
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await dayChip(student, 4).click();
    await expect(hourSlot(student, 16)).toContainText("Booked");
    await expect(hourSlot(student, 17)).toContainText("Booked");
    await expect(hourSlot(student, 18)).toContainText("Available");
    await expect(rpc("student2", "book_lesson_hours", { p_date: sgDate(4), p_start_hour: 17, p_num_hours: 1, p_location_text: "x" })).rejects.toThrow(
      /overlaps .*clinic/
    );
  });

  test("a clinic can't be created over a booked private lesson", async ({ open }) => {
    await arrange.court("E2E Overlap Court");
    await arrange.lesson("student1", sgDate(5), 14);
    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 5).click();
    await coach.getByRole("button", { name: "+ Add clinic" }).click();
    const dialog = coach.locator(".dialog");
    await dialog.getByLabel("Starts").fill("13:30");
    await dialog.getByLabel("Ends").fill("14:30");
    await dialog.getByRole("button", { name: "Create clinic" }).click();
    await expect(coach.locator(".error-banner")).toContainText("overlaps a private lesson");
  });

  test("coach edits a clinic: booked students see the new time", async ({ open }) => {
    const clinicId = await arrange.clinic(sgDate(6), "09:00", "10:00", 4, 25);
    const b = await rpc<{ id: string }>("student1", "book_slot", { p_slot_id: clinicId });
    await rpc("coach", "approve_booking", { p_booking_id: b.id });

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 6).click();
    await card(coach, "9:00 AM – 10:00 AM").getByRole("button", { name: "Edit" }).click();
    const dialog = coach.locator(".dialog");
    await expect(dialog).toContainText("1 booked");
    await dialog.getByLabel("Starts").fill("10:00");
    await dialog.getByLabel("Ends").fill("11:30");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card(coach, "10:00 AM – 11:30 AM")).toBeVisible();

    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await expect(card(student, "Group clinic · 10:00 AM").filter({ hasText: dateLabel(6) })).toContainText("Confirmed");
    const { data } = await (await as("student1")).from("notifications").select("title").eq("title", "Clinic changed");
    expect(data!.length).toBeGreaterThan(0);
  });

  test("coach cancels a clinic: bookings are cancelled and it disappears", async ({ open }) => {
    const clinicId = await arrange.clinic(sgDate(6), "15:00", "16:00");
    await rpc("student2", "book_slot", { p_slot_id: clinicId });

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 6).click();
    await card(coach, "3:00 PM – 4:00 PM").getByRole("button", { name: "Cancel clinic" }).click();
    const confirm = coach.getByRole("alertdialog", { name: "Cancel clinic" });
    await expect(confirm).toContainText("1 booked player");
    await confirm.getByRole("button", { name: "Cancel clinic" }).click();
    await expect(card(coach, "3:00 PM – 4:00 PM")).toHaveCount(0);

    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await expect(card(student, "Group clinic · 3:00 PM")).toHaveCount(0);
    await dayChip(student, 6).click();
    await expect(hourSlot(student, 15)).toContainText("Available");
  });
});
