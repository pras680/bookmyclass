import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  dateOnlyFromDate,
  busyHoursAsOccupancy,
  hourAvailability as computeHourAvailability,
  nextStringingStatus,
  weekRange,
  BOOKABLE_HOUR_RANGE,
  LESSON_HOURLY_RATE,
  type AppNotification,
  type BlockedHour,
  type Booking,
  type BusyHour,
  type Court,
  type Dependent,
  type RecurringRule,
  type WaitlistEntry,
  type DateOnly,
  type HourAvailability,
  type PackagePlan,
  type Profile,
  type Slot,
  type StringingJob,
  type StudentPackage,
} from "@bookmyclass/shared";
import { supabase } from "../lib/supabaseClient";

/// Single source of app state for the web client — the React counterpart
/// to ios/BookMyClass/Sources/BookMyClass/State/AppStore.swift. Screens
/// read/write through this store only, never `supabase` directly, same
/// rule as the iOS app. Fetch/mutation shapes below mirror that file
/// function-for-function; see it for the fuller picture (push tokens,
/// recurring rules, waitlist, dependents, coach roster — not yet ported
/// here, left as follow-up work once the web shell is in place).
interface AppStoreValue {
  session: Session | null;
  profile: Profile | null;
  isAuthBusy: boolean;
  authErrorMessage: string | null;
  errorMessage: string | null;
  setErrorMessage: (message: string | null) => void;

  courts: Court[];
  slots: Slot[];
  /// Every occupied lesson time for the coach (coach_busy_hours) — the
  /// only way a student sees classmates' bookings.
  busyHours: BusyHour[];
  waitlistEntries: WaitlistEntry[];
  recurringRules: RecurringRule[];
  dependents: Dependent[];
  bookings: Booking[];
  blockedHours: BlockedHour[];
  notifications: AppNotification[];
  coachProfile: Profile | null;
  stringingJobs: StringingJob[];
  packagePlans: PackagePlan[];
  studentPackages: StudentPackage[];

  visibleMonth: Date;
  setVisibleMonth: (date: Date) => void;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;

  /// The Home dashboard's own week-scoped data — deliberately independent
  /// of `visibleMonth` (see loadWeek), so browsing the Schedule tab to a
  /// different month can't affect the dashboard's numbers, and a week that
  /// spans two months is handled correctly.
  weekStart: Date;
  setWeekStart: (date: Date) => void;
  weekSlots: Slot[];
  weekBlockedHours: BlockedHour[];
  isWeekLoading: boolean;
  loadWeek: (start: Date) => Promise<void>;

  isSignedIn: boolean;
  isCoach: boolean;
  /// True for a coach, or a student who's actually linked to one — drives
  /// "you're not linked to a coach yet" empty states (see the invite-code
  /// signup migration; a student's coach_id can be null if the backfill
  /// somehow missed them, or in principle if an admin unlinks someone).
  isLinkedToCoach: boolean;
  unreadNotificationCount: number;

  signUp: (email: string, password: string, fullName: string, phone: string, inviteCode: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /// Pre-flight invite-code check for the sign-up form — returns the
  /// coach's name to confirm ("You'll join Coach Mei") or null if invalid.
  /// Doesn't touch authErrorMessage; the form owns that UX.
  lookupInviteCode: (code: string) => Promise<{ coachId: string; coachName: string } | null>;

  refreshAll: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;

  book: (slot: Slot, dependentId?: string | null) => Promise<boolean>;
  joinWaitlist: (slot: Slot, dependentId?: string | null) => Promise<boolean>;
  leaveWaitlist: (entry: WaitlistEntry) => Promise<boolean>;
  /// "Make it weekly": a rule the daily job turns into a pending booking
  /// two weeks ahead (materialize_recurring_bookings).
  createRecurringRule: (input: { dayOfWeek: number; startHour: number; numHours: number; locationText: string }) => Promise<boolean>;
  stopRecurringRule: (rule: RecurringRule) => Promise<boolean>;
  addDependent: (fullName: string) => Promise<boolean>;
  removeDependent: (dependent: Dependent) => Promise<boolean>;
  bookLessonHours: (
    date: DateOnly,
    startHour: number,
    numHours: number,
    locationText: string,
    packageId?: string | null,
    dependentId?: string | null
  ) => Promise<boolean>;
  cancelBooking: (booking: Booking) => Promise<boolean>;
  /// Confirmed booking: proposes the new time — the original stays booked
  /// until the coach approves/declines. Pending booking: moves it directly.
  /// Passing an open request re-proposes against its original.
  rescheduleBooking: (booking: Booking, date: DateOnly, startHour: number, numHours: number, locationText: string) => Promise<boolean>;
  /// Student keeps the original after the coach declined a new time.
  dismissRescheduleDecline: (booking: Booking) => Promise<boolean>;
  approveBooking: (booking: Booking) => Promise<boolean>;
  rejectBooking: (booking: Booking) => Promise<boolean>;
  markBookingPaid: (booking: Booking) => Promise<boolean>;
  markPaymentAwaiting: (booking: Booking) => Promise<boolean>;
  cancelPayment: (booking: Booking) => Promise<boolean>;

  blockHour: (date: DateOnly, hour: number) => Promise<boolean>;
  /// Coach-created group session. Times are "HH:MM"; a clinic always needs
  /// one of the coach's own courts (the slot trigger rejects another
  /// coach's court).
  createClinic: (input: { date: DateOnly; startTime: string; endTime: string; courtId: string; capacity: number; price: number }) => Promise<boolean>;
  createCourt: (name: string, address: string) => Promise<Court | null>;
  updateClinic: (slot: Slot, input: { date: DateOnly; startTime: string; endTime: string; courtId: string; capacity: number; price: number }) => Promise<boolean>;
  /// Cancels every booking on it and notifies those students; a clinic
  /// nobody ever booked is just deleted.
  cancelClinic: (slot: Slot) => Promise<boolean>;
  updateCourt: (court: Court, name: string, address: string) => Promise<boolean>;
  /// Fails (with a readable message) while any clinic still uses the court.
  deleteCourt: (court: Court) => Promise<boolean>;
  unblockHour: (blocked: BlockedHour) => Promise<boolean>;

  submitStringingRequest: (racket: string, stringType: string, tension: number, notes: string, readyByDate: DateOnly | null) => Promise<boolean>;
  markStringingPaid: (job: StringingJob) => Promise<boolean>;
  markStringingPaymentAwaiting: (job: StringingJob) => Promise<boolean>;
  cancelStringingPayment: (job: StringingJob) => Promise<boolean>;
  advanceStringingStatus: (job: StringingJob) => Promise<boolean>;

  updateProfile: (patch: Partial<Profile>) => Promise<boolean>;

  createPackagePlan: (name: string, numHours: number, price: number) => Promise<boolean>;
  deactivatePackagePlan: (plan: PackagePlan) => Promise<boolean>;
  purchasePackage: (plan: PackagePlan) => Promise<boolean>;
  markPackagePaymentAwaiting: (pkg: StudentPackage) => Promise<boolean>;
  cancelPackagePurchase: (pkg: StudentPackage) => Promise<boolean>;
  confirmPackagePaid: (pkg: StudentPackage) => Promise<boolean>;
  approvePackageRefund: (booking: Booking) => Promise<boolean>;
  rejectPackageRefund: (booking: Booking) => Promise<boolean>;

  hourAvailability: (date: DateOnly, hour: number) => HourAvailability;

  bookableHourRange: typeof BOOKABLE_HOUR_RANGE;
  lessonHourlyRate: number;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

/// The visible month, widened to always cover today through the next 15
/// days — the Schedule day chips and the reschedule sheet pick from that
/// window, which can cross into next month (it used to miss next month's
/// clinics and blocked hours entirely).
function monthRange(containing: Date): { start: Date; end: Date } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const horizon = new Date(today);
  horizon.setDate(today.getDate() + 15);
  const monthStart = new Date(containing.getFullYear(), containing.getMonth(), 1);
  const monthEnd = new Date(containing.getFullYear(), containing.getMonth() + 1, 1);
  return {
    start: monthStart < today ? monthStart : today,
    end: monthEnd > horizon ? monthEnd : horizon,
  };
}

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [courts, setCourts] = useState<Court[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [busyHours, setBusyHours] = useState<BusyHour[]>([]);
  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [dependents, setDependents] = useState<Dependent[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [blockedHours, setBlockedHours] = useState<BlockedHour[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [coachProfile, setCoachProfile] = useState<Profile | null>(null);
  const [stringingJobs, setStringingJobs] = useState<StringingJob[]>([]);
  const [packagePlans, setPackagePlans] = useState<PackagePlan[]>([]);
  const [studentPackages, setStudentPackages] = useState<StudentPackage[]>([]);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const [visibleMonth, setVisibleMonth] = useState<Date>(today);
  const [selectedDate, setSelectedDate] = useState<Date>(today);

  const [weekStart, setWeekStart] = useState<Date>(today);
  const [weekSlots, setWeekSlots] = useState<Slot[]>([]);
  const [weekBlockedHours, setWeekBlockedHours] = useState<BlockedHour[]>([]);
  const [isWeekLoading, setIsWeekLoading] = useState(false);

  const isSignedIn = session != null;
  const isCoach = profile?.role === "coach";
  const isLinkedToCoach = isCoach || profile?.coach_id != null;
  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  const fetchProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase.from("profiles").select().eq("id", userId).single();
    if (error) {
      setErrorMessage(`Couldn't load profile: ${error.message}`);
      return null;
    }
    setProfile(data as Profile);
    return data as Profile;
  }, []);

  const fetchCourts = useCallback(async () => {
    const { data, error } = await supabase.from("courts").select().order("name");
    if (error) return setErrorMessage(`Couldn't load courts: ${error.message}`);
    setCourts((data ?? []) as Court[]);
  }, []);

  const fetchCoachProfile = useCallback(async (currentProfile: Profile) => {
    // A coach's own "coach profile" is just themselves. A student's is
    // whichever coach their profile.coach_id actually names — not an
    // arbitrary `role='coach' limit 1` guess, which broke the instant a
    // second coach existed. Null coach_id (not yet linked) -> no coach
    // profile to show, not an error.
    if (currentProfile.role === "coach") {
      setCoachProfile(currentProfile);
      return;
    }
    if (!currentProfile.coach_id) {
      setCoachProfile(null);
      return;
    }
    const { data } = await supabase.from("profiles").select().eq("id", currentProfile.coach_id).single();
    setCoachProfile((data as Profile) ?? null);
  }, []);

  // Pure query helpers — return data, never call setState. Both the
  // month-scoped fetchers below AND the dashboard's loadWeek build on
  // these, so the dashboard's data can never be clobbered by (or clobber)
  // whatever month the Schedule tab's visibleMonth happens to be on.
  const querySlotsInRange = useCallback(async (start: Date, endExclusive: Date): Promise<Slot[]> => {
    const { data, error } = await supabase
      .from("slots")
      .select("*, court:courts(*)")
      .gte("date", dateOnlyFromDate(start))
      .lt("date", dateOnlyFromDate(endExclusive))
      .order("date")
      .order("start_time");
    if (error) {
      setErrorMessage(`Couldn't load slots: ${error.message}`);
      return [];
    }
    return (data ?? []) as Slot[];
  }, []);

  const queryBlockedHoursInRange = useCallback(async (start: Date, endExclusive: Date): Promise<BlockedHour[]> => {
    const { data, error } = await supabase
      .from("blocked_hours")
      .select()
      .gte("date", dateOnlyFromDate(start))
      .lt("date", dateOnlyFromDate(endExclusive));
    if (error) {
      setErrorMessage(`Couldn't load blocked hours: ${error.message}`);
      return [];
    }
    return (data ?? []) as BlockedHour[];
  }, []);

  // Slots plus busy hours: a student can read only their own lesson slots
  // (see the busy-hours migration), so other students' lessons come from
  // coach_busy_hours — times only, no who/where.
  const fetchSlots = useCallback(
    async (month: Date) => {
      const { start, end } = monthRange(month);
      const [slotRows, busy] = await Promise.all([
        querySlotsInRange(start, end),
        supabase.rpc("coach_busy_hours", { p_from: dateOnlyFromDate(start), p_to: dateOnlyFromDate(end) }),
      ]);
      setSlots(slotRows);
      if (busy.error) setErrorMessage(`Couldn't load availability: ${busy.error.message}`);
      else setBusyHours((busy.data ?? []) as BusyHour[]);
    },
    [querySlotsInRange]
  );

  const fetchBookings = useCallback(async () => {
    // `bookings` has two FKs to `profiles` (student_id, confirmed_by), so
    // the embed must be qualified by constraint name or PostgREST rejects
    // the query as ambiguous (PGRST201) — same gotcha as the iOS client.
    const { data, error } = await supabase
      .from("bookings")
      .select("*, slot:slots(*, court:courts(*)), student:profiles!bookings_student_id_fkey(*), dependent:dependents(full_name)")
      .order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load bookings: ${error.message}`);
    setBookings((data ?? []) as Booking[]);
  }, []);

  const fetchBlockedHours = useCallback(
    async (month: Date) => {
      const { start, end } = monthRange(month);
      setBlockedHours(await queryBlockedHoursInRange(start, end));
    },
    [queryBlockedHoursInRange]
  );

  const loadWeek = useCallback(
    async (start: Date) => {
      setIsWeekLoading(true);
      const { start: rangeStart, endExclusive } = weekRange(start);
      const [weekSlotsResult, weekBlockedResult] = await Promise.all([
        querySlotsInRange(rangeStart, endExclusive),
        queryBlockedHoursInRange(rangeStart, endExclusive),
      ]);
      setWeekSlots(weekSlotsResult);
      setWeekBlockedHours(weekBlockedResult);
      setIsWeekLoading(false);
    },
    [querySlotsInRange, queryBlockedHoursInRange]
  );

  const fetchNotifications = useCallback(async () => {
    const { data, error } = await supabase.from("notifications").select().order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load notifications: ${error.message}`);
    setNotifications((data ?? []) as AppNotification[]);
  }, []);

  const fetchStringingJobs = useCallback(async () => {
    // Same ambiguous-embed issue as fetchBookings() — qualify by FK name.
    const { data, error } = await supabase
      .from("stringing_jobs")
      .select("*, student:profiles!stringing_jobs_student_id_fkey(*)")
      .order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load stringing jobs: ${error.message}`);
    setStringingJobs((data ?? []) as StringingJob[]);
  }, []);

  const fetchPackagePlans = useCallback(async () => {
    const { data, error } = await supabase.from("package_plans").select().order("num_hours");
    if (error) return setErrorMessage(`Couldn't load package plans: ${error.message}`);
    setPackagePlans((data ?? []) as PackagePlan[]);
  }, []);

  const fetchStudentPackages = useCallback(async () => {
    // Same ambiguous-embed issue as fetchBookings() — qualify by FK name.
    const { data, error } = await supabase
      .from("student_packages")
      .select("*, student:profiles!student_packages_student_id_fkey(*)")
      .order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load packages: ${error.message}`);
    setStudentPackages((data ?? []) as StudentPackage[]);
  }, []);

  // Waitlist entries, weekly rules and family members — RLS scopes each to
  // the caller (a coach sees their own students' waitlist/rules).
  const fetchStudentExtras = useCallback(async () => {
    const [waitlist, rules, family] = await Promise.all([
      supabase.from("waitlist_entries").select().order("created_at"),
      supabase.from("recurring_rules").select().order("day_of_week").order("start_hour"),
      supabase.from("dependents").select().order("created_at"),
    ]);
    const error = waitlist.error ?? rules.error ?? family.error;
    if (error) return setErrorMessage(`Couldn't load your bookings setup: ${error.message}`);
    setWaitlistEntries((waitlist.data ?? []) as WaitlistEntry[]);
    setRecurringRules((rules.data ?? []) as RecurringRule[]);
    setDependents((family.data ?? []) as Dependent[]);
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      fetchStudentExtras(),
      fetchSlots(visibleMonth),
      fetchBookings(),
      fetchBlockedHours(visibleMonth),
      fetchNotifications(),
      fetchStringingJobs(),
      fetchPackagePlans(),
      fetchStudentPackages(),
      loadWeek(weekStart),
    ]);
  }, [
    fetchStudentExtras,
    fetchSlots,
    fetchBookings,
    fetchBlockedHours,
    fetchNotifications,
    fetchStringingJobs,
    fetchPackagePlans,
    fetchStudentPackages,
    loadWeek,
    visibleMonth,
    weekStart,
  ]);

  const lastSignedInUserId = useRef<string | null>(null);
  const realtimeChannel = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const clearData = useCallback(() => {
    setProfile(null);
    setCourts([]);
    setSlots([]);
    setBookings([]);
    setBlockedHours([]);
    setNotifications([]);
    setCoachProfile(null);
    setStringingJobs([]);
    setPackagePlans([]);
    setStudentPackages([]);
    setWeekSlots([]);
    setWeekBlockedHours([]);
    realtimeChannel.current?.unsubscribe();
    realtimeChannel.current = null;
  }, []);

  const subscribeRealtime = useCallback(
    (userId: string) => {
      realtimeChannel.current?.unsubscribe();
      const channel = supabase
        .channel("bookmyclass-changes")
        .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => {
          fetchBookings();
          fetchSlots(visibleMonth);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "slots" }, () => {
          fetchSlots(visibleMonth);
          loadWeek(weekStart);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "blocked_hours" }, () => {
          fetchBlockedHours(visibleMonth);
          loadWeek(weekStart);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "stringing_jobs" }, () => fetchStringingJobs())
        .on("postgres_changes", { event: "*", schema: "public", table: "package_plans" }, () => fetchPackagePlans())
        .on("postgres_changes", { event: "*", schema: "public", table: "student_packages" }, () => fetchStudentPackages())
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
          () => fetchNotifications()
        )
        .subscribe();
      realtimeChannel.current = channel;
    },
    [
      fetchBookings,
      fetchSlots,
      fetchBlockedHours,
      fetchStringingJobs,
      fetchPackagePlans,
      fetchStudentPackages,
      fetchNotifications,
      loadWeek,
      visibleMonth,
      weekStart,
    ]
  );

  const onSignedIn = useCallback(
    async (userId: string) => {
      // fetchCoachProfile needs the just-fetched profile's coach_id, so it
      // can't run in the same parallel batch as fetchProfile like the rest.
      const fetchedProfile = await fetchProfile(userId);
      await Promise.all([
        fetchCourts(),
        fetchSlots(visibleMonth),
        fetchBookings(),
        fetchBlockedHours(visibleMonth),
        fetchNotifications(),
        fetchedProfile ? fetchCoachProfile(fetchedProfile) : Promise.resolve(),
        fetchStringingJobs(),
        fetchPackagePlans(),
        fetchStudentPackages(),
        loadWeek(weekStart),
      ]);
      subscribeRealtime(userId);
    },
    [
      fetchProfile,
      fetchCourts,
      fetchSlots,
      fetchBookings,
      fetchBlockedHours,
      fetchNotifications,
      fetchCoachProfile,
      fetchStringingJobs,
      fetchPackagePlans,
      fetchStudentPackages,
      loadWeek,
      subscribeRealtime,
      visibleMonth,
      weekStart,
    ]
  );

  const isSignedInRef = useRef(false);
  isSignedInRef.current = isSignedIn;

  useEffect(() => {
    // Re-fetch the month-scoped data whenever the calendar's visible month
    // changes — mirrors BookView's .onChange(of: store.visibleMonth) in the
    // iOS app. Skipped before sign-in since RLS would just reject it.
    if (!isSignedInRef.current) return;
    void fetchSlots(visibleMonth);
    void fetchBlockedHours(visibleMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleMonth]);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      if (newSession) {
        if (lastSignedInUserId.current !== newSession.user.id) {
          lastSignedInUserId.current = newSession.user.id;
          void onSignedIn(newSession.user.id);
        }
      } else {
        lastSignedInUserId.current = null;
        clearData();
      }
    });
    return () => sub.subscription.unsubscribe();
    // Deliberately runs once — onSignedIn/clearData close over state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signUp = useCallback(async (email: string, password: string, fullName: string, phone: string, inviteCode: string) => {
    setIsAuthBusy(true);
    setAuthErrorMessage(null);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { role: "student", full_name: fullName, phone, invite_code: inviteCode.trim().toUpperCase() } },
    });
    if (error) {
      // The signup trigger raises INVALID_INVITE_CODE on a bad/missing
      // code, but GoTrue can wrap that as a generic 500 rather than
      // passing the message through (varies by version/environment) — the
      // sign-up form should already have caught this via lookupInviteCode
      // before ever calling signUp, so this is a fallback message only.
      setAuthErrorMessage(
        error.message.includes("INVALID_INVITE_CODE") || error.message.includes("Database error saving new user")
          ? "We couldn't verify that invite code — check it with your coach and try again."
          : error.message
      );
    }
    setIsAuthBusy(false);
  }, []);

  const lookupInviteCode = useCallback(async (code: string) => {
    const { data, error } = await supabase.rpc("lookup_invite_code", { p_code: code });
    if (error || !data || data.length === 0) return null;
    return { coachId: data[0].coach_id, coachName: data[0].coach_name };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setIsAuthBusy(true);
    setAuthErrorMessage(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setAuthErrorMessage(error.message);
    setIsAuthBusy(false);
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    const { error } = await supabase.from("notifications").update({ read: true }).in("id", unreadIds);
    if (error) return setErrorMessage(`Couldn't update notifications: ${error.message}`);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, [notifications]);

  const book = useCallback(
    async (slot: Slot, dependentId?: string | null) => {
      const { error } = await supabase.rpc("book_slot", { p_slot_id: slot.id, p_dependent_id: dependentId ?? null });
      if (error) {
        setErrorMessage(`Couldn't book that slot: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
  );

  const joinWaitlist = useCallback(
    async (slot: Slot, dependentId?: string | null) => {
      const { error } = await supabase.rpc("join_waitlist", { p_slot_id: slot.id, p_dependent_id: dependentId ?? null });
      if (error) {
        setErrorMessage(`Couldn't join the waitlist: ${error.message}`);
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [fetchStudentExtras]
  );

  const leaveWaitlist = useCallback(
    async (entry: WaitlistEntry) => {
      const { error } = await supabase.from("waitlist_entries").delete().eq("id", entry.id);
      if (error) {
        setErrorMessage(`Couldn't leave the waitlist: ${error.message}`);
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [fetchStudentExtras]
  );

  const createRecurringRule = useCallback(
    async (input: { dayOfWeek: number; startHour: number; numHours: number; locationText: string }) => {
      if (!session?.user.id) return false;
      // coach_id is filled by the insert trigger from the student's own coach.
      const { error } = await supabase.from("recurring_rules").insert({
        student_id: session.user.id,
        day_of_week: input.dayOfWeek,
        start_hour: input.startHour,
        num_hours: input.numHours,
        location_text: input.locationText,
      });
      if (error) {
        setErrorMessage(`Couldn't make it weekly: ${error.message}`);
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [session, fetchStudentExtras]
  );

  const stopRecurringRule = useCallback(
    async (rule: RecurringRule) => {
      const { error } = await supabase.from("recurring_rules").delete().eq("id", rule.id);
      if (error) {
        setErrorMessage(`Couldn't stop that weekly booking: ${error.message}`);
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [fetchStudentExtras]
  );

  const addDependent = useCallback(
    async (fullName: string) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("dependents").insert({ parent_id: session.user.id, full_name: fullName });
      if (error) {
        setErrorMessage(`Couldn't add that family member: ${error.message}`);
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [session, fetchStudentExtras]
  );

  const removeDependent = useCallback(
    async (dependent: Dependent) => {
      const { error } = await supabase.from("dependents").delete().eq("id", dependent.id);
      if (error) {
        setErrorMessage(
          error.code === "23503"
            ? `${dependent.full_name} has bookings or waitlist spots, so they can't be removed.`
            : `Couldn't remove that family member: ${error.message}`
        );
        return false;
      }
      await fetchStudentExtras();
      return true;
    },
    [fetchStudentExtras]
  );

  const bookLessonHours = useCallback(
    async (date: DateOnly, startHour: number, numHours: number, locationText: string, packageId?: string | null, dependentId?: string | null) => {
      const { error } = await supabase.rpc("book_lesson_hours", {
        p_date: date,
        p_start_hour: startHour,
        p_num_hours: numHours,
        p_location_text: locationText,
        p_package_id: packageId ?? null,
        p_dependent_id: dependentId ?? null,
      });
      if (error) {
        setErrorMessage(`Couldn't book that time: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings(), fetchStudentPackages()]);
      return true;
    },
    [fetchSlots, fetchBookings, fetchStudentPackages, visibleMonth]
  );

  const cancelBooking = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("cancel_booking", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that booking: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings(), fetchStudentPackages()]);
      return true;
    },
    [fetchSlots, fetchBookings, fetchStudentPackages, visibleMonth]
  );

  const rescheduleBooking = useCallback(
    async (booking: Booking, date: DateOnly, startHour: number, numHours: number, locationText: string) => {
      const { error } = await supabase.rpc("reschedule_booking", {
        p_booking_id: booking.id,
        p_date: date,
        p_start_hour: startHour,
        p_num_hours: numHours,
        p_location_text: locationText,
      });
      if (error) {
        setErrorMessage(`Couldn't reschedule: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings(), fetchStudentPackages()]);
      return true;
    },
    [fetchSlots, fetchBookings, fetchStudentPackages, visibleMonth]
  );

  const dismissRescheduleDecline = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("dismiss_reschedule_decline", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't update that booking: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const approveBooking = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("approve_booking", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't approve that booking: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const rejectBooking = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("reject_booking", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't decline that booking: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings(), fetchStudentPackages()]);
      return true;
    },
    [fetchSlots, fetchBookings, fetchStudentPackages, visibleMonth]
  );

  const markBookingPaid = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("mark_booking_paid", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't confirm payment: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const markPaymentAwaiting = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("mark_payment_awaiting", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't mark that as paid: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const cancelPayment = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("cancel_payment", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that payment: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const blockHour = useCallback(
    async (date: DateOnly, hour: number) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("blocked_hours").insert({ coach_id: session.user.id, date, start_hour: hour });
      if (error) {
        setErrorMessage(`Couldn't block that hour: ${error.message}`);
        return false;
      }
      await fetchBlockedHours(visibleMonth);
      return true;
    },
    [session, fetchBlockedHours, visibleMonth]
  );

  const unblockHour = useCallback(
    async (blocked: BlockedHour) => {
      const { error } = await supabase.from("blocked_hours").delete().eq("id", blocked.id);
      if (error) {
        setErrorMessage(`Couldn't unblock that hour: ${error.message}`);
        return false;
      }
      await fetchBlockedHours(visibleMonth);
      return true;
    },
    [fetchBlockedHours, visibleMonth]
  );

  const submitStringingRequest = useCallback(
    async (racket: string, stringType: string, tension: number, notes: string, readyByDate: DateOnly | null) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("stringing_jobs").insert({
        student_id: session.user.id,
        racket,
        string_type: stringType,
        tension,
        notes: notes || null,
        ready_by_date: readyByDate,
        price: 45,
      });
      if (error) {
        setErrorMessage(`Couldn't submit that request: ${error.message}`);
        return false;
      }
      await fetchStringingJobs();
      return true;
    },
    [session, fetchStringingJobs]
  );

  const markStringingPaid = useCallback(
    async (job: StringingJob) => {
      const { error } = await supabase.rpc("mark_stringing_paid", { p_job_id: job.id });
      if (error) {
        setErrorMessage(`Couldn't confirm payment: ${error.message}`);
        return false;
      }
      await fetchStringingJobs();
      return true;
    },
    [fetchStringingJobs]
  );

  const markStringingPaymentAwaiting = useCallback(
    async (job: StringingJob) => {
      const { error } = await supabase.rpc("mark_stringing_payment_awaiting", { p_job_id: job.id });
      if (error) {
        setErrorMessage(`Couldn't mark that as paid: ${error.message}`);
        return false;
      }
      await fetchStringingJobs();
      return true;
    },
    [fetchStringingJobs]
  );

  const cancelStringingPayment = useCallback(
    async (job: StringingJob) => {
      const { error } = await supabase.rpc("cancel_stringing_payment", { p_job_id: job.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that payment: ${error.message}`);
        return false;
      }
      await fetchStringingJobs();
      return true;
    },
    [fetchStringingJobs]
  );

  const advanceStringingStatus = useCallback(
    async (job: StringingJob) => {
      const next = nextStringingStatus(job.status);
      if (!next) return false;
      const { error } = await supabase.from("stringing_jobs").update({ status: next }).eq("id", job.id);
      if (error) {
        setErrorMessage(`Couldn't update that job: ${error.message}`);
        return false;
      }
      await fetchStringingJobs();
      return true;
    },
    [fetchStringingJobs]
  );

  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("profiles").update(patch).eq("id", session.user.id);
      if (error) {
        setErrorMessage(`Couldn't save your profile: ${error.message}`);
        return false;
      }
      await fetchProfile(session.user.id);
      return true;
    },
    [session, fetchProfile]
  );

  const createClinic = useCallback(
    async (input: { date: DateOnly; startTime: string; endTime: string; courtId: string; capacity: number; price: number }) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("slots").insert({
        coach_id: session.user.id,
        court_id: input.courtId,
        date: input.date,
        start_time: input.startTime,
        end_time: input.endTime,
        type: "clinic",
        capacity: input.capacity,
        price: input.price,
      });
      if (error) {
        setErrorMessage(`Couldn't create that clinic: ${error.message}`);
        return false;
      }
      await fetchSlots(visibleMonth);
      return true;
    },
    [session, fetchSlots, visibleMonth]
  );

  const updateClinic = useCallback(
    async (slot: Slot, input: { date: DateOnly; startTime: string; endTime: string; courtId: string; capacity: number; price: number }) => {
      const { error } = await supabase.rpc("update_clinic", {
        p_slot_id: slot.id,
        p_date: input.date,
        p_start_time: input.startTime,
        p_end_time: input.endTime,
        p_capacity: input.capacity,
        p_price: input.price,
        p_court_id: input.courtId,
      });
      if (error) {
        setErrorMessage(`Couldn't update that clinic: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
  );

  const cancelClinic = useCallback(
    async (slot: Slot) => {
      const { error } = await supabase.rpc("cancel_clinic", { p_slot_id: slot.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that clinic: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
  );

  const updateCourt = useCallback(
    async (court: Court, name: string, address: string) => {
      const { error } = await supabase.from("courts").update({ name, address }).eq("id", court.id);
      if (error) {
        setErrorMessage(`Couldn't update that court: ${error.message}`);
        return false;
      }
      await Promise.all([fetchCourts(), fetchSlots(visibleMonth)]);
      return true;
    },
    [fetchCourts, fetchSlots, visibleMonth]
  );

  const deleteCourt = useCallback(
    async (court: Court) => {
      const { error } = await supabase.from("courts").delete().eq("id", court.id);
      if (error) {
        setErrorMessage(
          error.code === "23503"
            ? `${court.name} is used by clinics, so it can't be removed — rename it instead.`
            : `Couldn't remove that court: ${error.message}`
        );
        return false;
      }
      await fetchCourts();
      return true;
    },
    [fetchCourts]
  );

  const createCourt = useCallback(
    async (name: string, address: string) => {
      // coach_id is filled by the courts insert trigger from the acting coach.
      const { data, error } = await supabase.from("courts").insert({ name, address }).select().single();
      if (error) {
        setErrorMessage(`Couldn't add that court: ${error.message}`);
        return null;
      }
      await fetchCourts();
      return data as Court;
    },
    [fetchCourts]
  );

  const createPackagePlan = useCallback(
    async (name: string, numHours: number, price: number) => {
      if (!session?.user.id) return false;
      const { error } = await supabase.from("package_plans").insert({ coach_id: session.user.id, name, num_hours: numHours, price });
      if (error) {
        setErrorMessage(`Couldn't create that package plan: ${error.message}`);
        return false;
      }
      await fetchPackagePlans();
      return true;
    },
    [session, fetchPackagePlans]
  );

  const deactivatePackagePlan = useCallback(
    async (plan: PackagePlan) => {
      const { error } = await supabase.from("package_plans").update({ active: false }).eq("id", plan.id);
      if (error) {
        setErrorMessage(`Couldn't deactivate that plan: ${error.message}`);
        return false;
      }
      await fetchPackagePlans();
      return true;
    },
    [fetchPackagePlans]
  );

  const purchasePackage = useCallback(
    async (plan: PackagePlan) => {
      const { error } = await supabase.rpc("purchase_package", { p_plan_id: plan.id });
      if (error) {
        setErrorMessage(`Couldn't purchase that package: ${error.message}`);
        return false;
      }
      await fetchStudentPackages();
      return true;
    },
    [fetchStudentPackages]
  );

  const markPackagePaymentAwaiting = useCallback(
    async (pkg: StudentPackage) => {
      const { error } = await supabase.rpc("mark_package_payment_awaiting", { p_package_id: pkg.id });
      if (error) {
        setErrorMessage(`Couldn't mark that as paid: ${error.message}`);
        return false;
      }
      await fetchStudentPackages();
      return true;
    },
    [fetchStudentPackages]
  );

  const cancelPackagePurchase = useCallback(
    async (pkg: StudentPackage) => {
      const { error } = await supabase.rpc("cancel_package_purchase", { p_package_id: pkg.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that purchase: ${error.message}`);
        return false;
      }
      await fetchStudentPackages();
      return true;
    },
    [fetchStudentPackages]
  );

  const confirmPackagePaid = useCallback(
    async (pkg: StudentPackage) => {
      const { error } = await supabase.rpc("confirm_package_paid", { p_package_id: pkg.id });
      if (error) {
        setErrorMessage(`Couldn't confirm payment: ${error.message}`);
        return false;
      }
      await fetchStudentPackages();
      return true;
    },
    [fetchStudentPackages]
  );

  const approvePackageRefund = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("approve_package_refund", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't approve that refund: ${error.message}`);
        return false;
      }
      await Promise.all([fetchBookings(), fetchStudentPackages()]);
      return true;
    },
    [fetchBookings, fetchStudentPackages]
  );

  const rejectPackageRefund = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("reject_package_refund", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't reject that refund: ${error.message}`);
        return false;
      }
      await fetchBookings();
      return true;
    },
    [fetchBookings]
  );

  const hourAvailability = useCallback(
    // Clinics occupy the coach's hours too — the server refuses a lesson
    // overlapping one, so the grids must show them as taken.
    (date: DateOnly, hour: number) =>
      computeHourAvailability(date, hour, [...bookings, ...busyHoursAsOccupancy(busyHours)], blockedHours, { clinicSlots: slots }),
    [bookings, busyHours, blockedHours, slots]
  );

  const value: AppStoreValue = {
    session,
    profile,
    isAuthBusy,
    authErrorMessage,
    errorMessage,
    setErrorMessage,
    courts,
    slots,
    busyHours,
    bookings,
    blockedHours,
    notifications,
    coachProfile,
    stringingJobs,
    packagePlans,
    studentPackages,
    visibleMonth,
    setVisibleMonth,
    selectedDate,
    setSelectedDate,
    weekStart,
    setWeekStart,
    weekSlots,
    weekBlockedHours,
    isWeekLoading,
    loadWeek,
    isSignedIn,
    isCoach,
    isLinkedToCoach,
    unreadNotificationCount,
    signUp,
    signIn,
    signOut,
    lookupInviteCode,
    refreshAll,
    markAllNotificationsRead,
    book,
    bookLessonHours,
    cancelBooking,
    rescheduleBooking,
    dismissRescheduleDecline,
    approveBooking,
    rejectBooking,
    markBookingPaid,
    markPaymentAwaiting,
    cancelPayment,
    blockHour,
    unblockHour,
    createClinic,
    createCourt,
    updateClinic,
    cancelClinic,
    updateCourt,
    deleteCourt,
    joinWaitlist,
    leaveWaitlist,
    createRecurringRule,
    stopRecurringRule,
    addDependent,
    removeDependent,
    waitlistEntries,
    recurringRules,
    dependents,
    submitStringingRequest,
    markStringingPaid,
    markStringingPaymentAwaiting,
    cancelStringingPayment,
    advanceStringingStatus,
    updateProfile,
    createPackagePlan,
    deactivatePackagePlan,
    purchasePackage,
    markPackagePaymentAwaiting,
    cancelPackagePurchase,
    confirmPackagePaid,
    approvePackageRefund,
    rejectPackageRefund,
    hourAvailability,
    bookableHourRange: BOOKABLE_HOUR_RANGE,
    // Same fallback _create_lesson_booking uses server-side, so the quoted
    // price always matches what the booking row will actually say.
    lessonHourlyRate: coachProfile?.hourly_rate ?? LESSON_HOURLY_RATE,
  };

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error("useAppStore must be used within an AppStoreProvider");
  return ctx;
}
