// Typed parameter shapes for every Postgres RPC function the app calls
// (see supabase/migrations/*rpc*.sql and *reschedule_recurring_waitlist.sql
// for the actual definitions/authorization checks — this file documents
// their signatures for client callers, it doesn't enforce anything itself).
// Param keys are snake_case because that's what supabase-js sends straight
// through to Postgres's named arguments — no key-casing translation layer
// like the iOS client's encoder.
import type { Booking, BusyHour, Slot, StringingJob, StudentPackage, WaitlistEntry } from "./types.js";

export interface RpcSignatures {
  book_slot: {
    params: { p_slot_id: string; p_dependent_id?: string | null };
    returns: Booking;
  };
  book_lesson_hours: {
    params: {
      p_date: string;
      p_start_hour: number;
      p_num_hours: number;
      p_location_text: string;
      p_dependent_id?: string | null;
      p_package_id?: string | null;
    };
    returns: Booking;
  };
  reschedule_booking: {
    params: {
      p_booking_id: string;
      p_date: string;
      p_start_hour: number;
      p_num_hours: number;
      p_location_text: string;
    };
    returns: Booking;
  };
  cancel_booking: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  coach_busy_hours: {
    params: { p_from: string; p_to: string };
    returns: BusyHour[];
  };
  update_clinic: {
    params: {
      p_slot_id: string;
      p_date: string;
      p_start_time: string;
      p_end_time: string;
      p_capacity: number;
      p_price: number;
      p_court_id: string | null;
    };
    returns: Slot;
  };
  cancel_clinic: {
    params: { p_slot_id: string };
    returns: void;
  };
  dismiss_reschedule_decline: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  approve_booking: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  reject_booking: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  mark_booking_paid: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  mark_payment_awaiting: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  cancel_payment: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  mark_stringing_paid: {
    params: { p_job_id: string };
    returns: StringingJob;
  };
  mark_stringing_payment_awaiting: {
    params: { p_job_id: string };
    returns: StringingJob;
  };
  cancel_stringing_payment: {
    params: { p_job_id: string };
    returns: StringingJob;
  };
  join_waitlist: {
    params: { p_slot_id: string; p_dependent_id?: string | null };
    returns: WaitlistEntry;
  };
  purchase_package: {
    params: { p_plan_id: string };
    returns: StudentPackage;
  };
  mark_package_payment_awaiting: {
    params: { p_package_id: string };
    returns: StudentPackage;
  };
  cancel_package_purchase: {
    params: { p_package_id: string };
    returns: StudentPackage;
  };
  confirm_package_paid: {
    params: { p_package_id: string };
    returns: StudentPackage;
  };
  approve_package_refund: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  reject_package_refund: {
    params: { p_booking_id: string };
    returns: Booking;
  };
  /// Pre-flight invite-code validation for student sign-up — callable
  /// before a session exists (granted to `anon`). Returns zero rows for an
  /// invalid code rather than erroring, so the caller just checks length.
  lookup_invite_code: {
    params: { p_code: string };
    returns: { coach_id: string; coach_name: string }[];
  };
}

export type RpcName = keyof RpcSignatures;
