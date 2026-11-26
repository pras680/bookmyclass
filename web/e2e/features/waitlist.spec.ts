import { test, expect, gotoTab, dayChip, card, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";
import { arrange, as, rpc } from "../support/api";
import { dateLabel, sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

test.describe("Feature: clinic waitlist", () => {
  test("full clinic -> join waitlist -> a spot frees up -> promoted to a pending booking", async ({ open }) => {
    const clinicId = await arrange.clinic(sgDate(3), "17:00", "18:00", 2, 30);
    const first = await rpc<{ id: string }>("student1", "book_slot", { p_slot_id: clinicId });
    await rpc("coach", "approve_booking", { p_booking_id: first.id });
    // Fill the second spot with student 1's family member.
    const family = await as("student1");
    const { data: dep } = await family.from("dependents").insert({ parent_id: (await family.auth.getUser()).data.user!.id, full_name: "Waitlist Kid" }).select().single();
    await rpc("student1", "book_slot", { p_slot_id: clinicId, p_dependent_id: dep!.id });

    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await dayChip(student, 3).click();
    const offered = card(student, "5:00 PM – 6:00 PM");
    await expect(offered).toContainText("2/2 spots");
    await offered.getByRole("button", { name: "Join waitlist" }).click();
    await expect(offered).toContainText("On waitlist");

    const coach = await open("coach");
    await gotoTab(coach, "Schedule");
    await dayChip(coach, 3).click();
    await expect(card(coach, "5:00 PM – 6:00 PM")).toContainText("1 waiting");

    await rpc("student1", "cancel_booking", { p_booking_id: first.id });
    await refresh(student, "Schedule");
    await expect(card(student, "Group clinic · 5:00 PM").filter({ hasText: dateLabel(3) })).toContainText("Pending");
    await dayChip(student, 3).click();
    await expect(card(student, "5:00 PM – 6:00 PM")).toContainText("You're in");
  });

  test("leaving the waitlist", async ({ open }) => {
    const clinicId = await arrange.clinic(sgDate(4), "17:00", "18:00", 2, 30);
    await rpc("student1", "book_slot", { p_slot_id: clinicId });
    await rpc("student2", "book_slot", { p_slot_id: clinicId });
    const family = await as("student2");
    const me = (await family.auth.getUser()).data.user!.id;
    const { data: dep } = await family.from("dependents").insert({ parent_id: me, full_name: "Leaver Kid" }).select().single();
    await rpc("student2", "join_waitlist", { p_slot_id: clinicId, p_dependent_id: dep!.id });

    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await student.getByLabel("Who's playing?").selectOption({ label: "Leaver Kid" });
    await dayChip(student, 4).click();
    const offered = card(student, "5:00 PM – 6:00 PM");
    await offered.getByRole("button", { name: "Leave waitlist" }).click();
    await expect(offered.getByRole("button", { name: "Join waitlist" })).toBeVisible();
  });

  test("an already-booked student sees 'You're in' instead of Join", async ({ open }) => {
    const clinicId = await arrange.clinic(sgDate(5), "17:00", "18:00", 4, 30);
    await rpc("student1", "book_slot", { p_slot_id: clinicId });
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await dayChip(student, 5).click();
    const offered = card(student, "5:00 PM – 6:00 PM");
    await expect(offered).toContainText("You're in");
    await expect(offered.getByRole("button", { name: "Join" })).toHaveCount(0);
  });
});
