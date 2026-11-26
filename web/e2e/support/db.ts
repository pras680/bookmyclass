import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { REPO_ROOT } from "./env";

/// Runs SQL against the linked project with the Supabase CLI (admin).
/// Only for things no client can do — resetting the e2e accounts' data and
/// moving a session into the past. Everything else is arranged through the
/// real RPCs as the e2e users (see api.ts).
export function sql(query: string): unknown[] {
  const dir = mkdtempSync(join(tmpdir(), "bmc-e2e-"));
  const file = join(dir, "q.sql");
  writeFileSync(file, query);
  const out = execFileSync("supabase", ["db", "query", "--linked", "-f", file, "-o", "json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const start = out.indexOf("{");
  if (start === -1) return [];
  const parsed = JSON.parse(out.slice(start)) as { rows?: unknown[] };
  return parsed.rows ?? [];
}

/// Wipes every row owned by the e2e coach/students (never demo data).
export function resetE2EData(): void {
  execFileSync("supabase", ["db", "query", "--linked", "-f", resolve(REPO_ROOT, "supabase/e2e_reset.sql")], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "ignore", "pipe"],
  });
}

/// Moves a booking's session to yesterday — the only way to get a session
/// that "has happened" (payments, completion) without waiting.
export function moveBookingToPast(bookingId: string): void {
  sql(`update public.slots set date = (now() at time zone 'Asia/Singapore')::date - 1
       where id = (select slot_id from public.bookings where id = '${bookingId}');`);
}

/// Moves a booking's session to start ~2 hours from now (inside 24h).
export function moveBookingIntoNext24h(bookingId: string): void {
  sql(`update public.slots
         set date = (now() at time zone 'Asia/Singapore' + interval '2 hours')::date,
             start_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '2 hours')::time,
             end_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '3 hours')::time
       where id = (select slot_id from public.bookings where id = '${bookingId}');`);
}

export function runCompletionJob(): void {
  sql("select public.complete_past_bookings();");
}
