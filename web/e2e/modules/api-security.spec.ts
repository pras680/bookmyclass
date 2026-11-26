import { test, expect } from "@playwright/test";
import { resetE2EData } from "../support/db";
import { arrange, as, rpc, userId } from "../support/api";
import { sgDate } from "../support/dates";

// What a signed-in student can do by calling the API directly, bypassing
// the UI — the RLS/RPC guarantees the app relies on.
test.beforeAll(resetE2EData);

test.describe("Module: API security (as a real signed-in student)", () => {
  test("cannot mark own booking paid by writing the table directly", async () => {
    const b = await arrange.confirmedLesson("student1", sgDate(4), 9);
    const s1 = await as("student1");
    const { data } = await s1.from("bookings").update({ payment_status: "paid", paid: true, price: 0 }).eq("id", b.id).select();
    expect(data ?? []).toHaveLength(0);
    const { data: row } = await s1.from("bookings").select("payment_status, price").eq("id", b.id).single();
    expect(row).toMatchObject({ payment_status: "unpaid", price: 80 });
  });

  test("cannot grant themselves a paid package", async () => {
    const s1 = await as("student1");
    const { error } = await s1.from("student_packages").insert({
      student_id: await userId("student1"), plan_name: "free", total_hours: 100, remaining_hours: 100, price: 0, payment_status: "paid",
    });
    expect(error?.message).toMatch(/row-level security/);
  });

  test("stringing price and payment state are set by the server", async () => {
    const s1 = await as("student1");
    const { data, error } = await s1
      .from("stringing_jobs")
      .insert({ student_id: await userId("student1"), racket: "API racket", string_type: "Poly", tension: 50, price: 0, payment_status: "paid", paid: true })
      .select()
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ price: 45, payment_status: "unpaid", paid: false, status: "queued" });
  });

  test("cannot read a classmate's booking or lesson location", async () => {
    const b = await arrange.lesson("student1", sgDate(4), 12, 1, "Secret condo court");
    const s2 = await as("student2");
    const { data: bookings } = await s2.from("bookings").select("id").eq("id", b.id);
    expect(bookings).toHaveLength(0);
    const { data: slots } = await s2.from("slots").select("location_text").eq("id", b.slot_id);
    expect(slots).toHaveLength(0);
  });

  test("busy hours expose a classmate's time, not who or where", async () => {
    await arrange.lesson("student1", sgDate(4), 14, 1, "Another secret court");
    const busy = await rpc<{ date: string; start_time: string; booking_id: string | null }[]>("student2", "coach_busy_hours", {
      p_from: sgDate(0), p_to: sgDate(10),
    });
    const row = busy.find((h) => h.date === sgDate(4) && h.start_time === "14:00:00");
    expect(row).toBeDefined();
    expect(row!.booking_id).toBeNull();
    expect(Object.keys(row!)).toEqual(["date", "start_time", "end_time", "booking_id"]);
  });

  test("internal functions are not callable", async () => {
    const s1 = await as("student1");
    const { error } = await s1.rpc("_create_lesson_booking", {
      p_student_id: await userId("student2"), p_date: sgDate(6), p_start_hour: 9, p_num_hours: 1, p_location_text: "x",
    });
    expect(error?.message).toMatch(/permission denied|Could not find/);
    const { error: e2 } = await s1.rpc("complete_past_bookings");
    expect(e2?.message).toMatch(/permission denied|Could not find/);
  });

  test("a student cannot approve their own booking", async () => {
    const b = await arrange.lesson("student2", sgDate(4), 16);
    await expect(rpc("student2", "approve_booking", { p_booking_id: b.id })).rejects.toThrow(/Only the coach/);
  });
});
