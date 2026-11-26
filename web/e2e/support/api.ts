import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ACCOUNTS, SUPABASE_ANON_KEY, SUPABASE_URL, type Role } from "./env";

const clients = new Map<Role, Promise<SupabaseClient>>();

/// A supabase-js client signed in as an e2e user — arranges test data
/// through the same RPCs and RLS a real client goes through.
export function as(role: Role): Promise<SupabaseClient> {
  let client = clients.get(role);
  if (!client) {
    client = (async () => {
      const c = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error } = await c.auth.signInWithPassword({ email: ACCOUNTS[role].email, password: ACCOUNTS[role].password });
      if (error) throw new Error(`sign-in as ${role} failed: ${error.message}`);
      return c;
    })();
    clients.set(role, client);
  }
  return client;
}

/// Calls an RPC as `role`, throwing on error.
export async function rpc<T = unknown>(role: Role, fn: string, params: Record<string, unknown> = {}): Promise<T> {
  const client = await as(role);
  const { data, error } = await client.rpc(fn, params);
  if (error) throw new Error(`${fn} as ${role}: ${error.message}`);
  return data as T;
}

export async function userId(role: Role): Promise<string> {
  const client = await as(role);
  const { data } = await client.auth.getUser();
  return data.user!.id;
}

type Booking = { id: string; status: string; payment_status: string; slot_id: string };

export const arrange = {
  async lesson(role: Role, date: string, startHour: number, numHours = 1, location = "E2E Court", packageId?: string): Promise<Booking> {
    return rpc<Booking>(role, "book_lesson_hours", {
      p_date: date,
      p_start_hour: startHour,
      p_num_hours: numHours,
      p_location_text: location,
      p_package_id: packageId ?? null,
    });
  },
  async confirmedLesson(role: Role, date: string, startHour: number, numHours = 1, location = "E2E Court", packageId?: string) {
    const b = await arrange.lesson(role, date, startHour, numHours, location, packageId);
    await rpc("coach", "approve_booking", { p_booking_id: b.id });
    return b;
  },
  async court(name = "E2E Court A", address = "E2E Tennis Centre"): Promise<string> {
    const c = await as("coach");
    const { data, error } = await c.from("courts").insert({ name, address }).select().single();
    if (error) throw error;
    return data.id as string;
  },
  async clinic(date: string, start: string, end: string, capacity = 4, price = 30, courtId?: string): Promise<string> {
    const c = await as("coach");
    const court = courtId ?? (await arrange.court());
    const { data, error } = await c
      .from("slots")
      .insert({ coach_id: await userId("coach"), court_id: court, date, start_time: start, end_time: end, type: "clinic", capacity, price })
      .select()
      .single();
    if (error) throw error;
    return data.id as string;
  },
  async plan(name = "E2E 4-Pack", hours = 4, price = 300): Promise<string> {
    const c = await as("coach");
    const { data, error } = await c.from("package_plans").insert({ coach_id: await userId("coach"), name, num_hours: hours, price }).select().single();
    if (error) throw error;
    return data.id as string;
  },
  /// A paid package for a student, through the real purchase -> self-report -> confirm flow.
  async paidPackage(role: Role, hours = 4): Promise<string> {
    const planId = await arrange.plan(`E2E ${hours}-Pack`, hours, hours * 75);
    const pkg = await rpc<{ id: string }>(role, "purchase_package", { p_plan_id: planId });
    await rpc(role, "mark_package_payment_awaiting", { p_package_id: pkg.id });
    await rpc("coach", "confirm_package_paid", { p_package_id: pkg.id });
    return pkg.id;
  },
};
