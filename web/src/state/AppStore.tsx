import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  dateOnlyFromDate,
  hourAvailability as computeHourAvailability,
  BOOKABLE_HOUR_RANGE,
  LESSON_HOURLY_RATE,
  type AppNotification,
  type BlockedHour,
  type Booking,
  type Court,
  type DateOnly,
  type HourAvailability,
  type Profile,
  type Slot,
} from "@bookmyclass/shared";
import { supabase } from "../lib/supabaseClient";

/// Single source of app state for the web client — the React counterpart
/// to ios/BookMyClass/Sources/BookMyClass/State/AppStore.swift. Screens
/// read/write through this store only, never `supabase` directly, same
/// rule as the iOS app. Fetch/mutation shapes below mirror that file
/// function-for-function; see it for the fuller picture (push tokens,
/// stringing jobs, recurring rules, waitlist, coach roster — not yet
/// ported here, left as follow-up work once the web shell is in place).
interface AppStoreValue {
  session: Session | null;
  profile: Profile | null;
  isAuthBusy: boolean;
  authErrorMessage: string | null;
  errorMessage: string | null;
  setErrorMessage: (message: string | null) => void;

  courts: Court[];
  slots: Slot[];
  bookings: Booking[];
  blockedHours: BlockedHour[];
  notifications: AppNotification[];

  visibleMonth: Date;
  setVisibleMonth: (date: Date) => void;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;

  isSignedIn: boolean;
  isCoach: boolean;
  unreadNotificationCount: number;

  signUp: (email: string, password: string, fullName: string, phone: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;

  refreshAll: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;

  book: (slot: Slot) => Promise<boolean>;
  bookLessonHours: (date: DateOnly, startHour: number, numHours: number, locationText: string) => Promise<boolean>;
  cancelBooking: (booking: Booking) => Promise<boolean>;
  approveBooking: (booking: Booking) => Promise<boolean>;
  rejectBooking: (booking: Booking) => Promise<boolean>;
  markBookingPaid: (booking: Booking) => Promise<boolean>;

  hourAvailability: (date: DateOnly, hour: number) => HourAvailability;

  bookableHourRange: typeof BOOKABLE_HOUR_RANGE;
  lessonHourlyRate: number;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

function monthRange(containing: Date): { start: Date; end: Date } {
  const start = new Date(containing.getFullYear(), containing.getMonth(), 1);
  const end = new Date(containing.getFullYear(), containing.getMonth() + 1, 1);
  return { start, end };
}

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [courts, setCourts] = useState<Court[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [blockedHours, setBlockedHours] = useState<BlockedHour[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const [visibleMonth, setVisibleMonth] = useState<Date>(today);
  const [selectedDate, setSelectedDate] = useState<Date>(today);

  const isSignedIn = session != null;
  const isCoach = profile?.role === "coach";
  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  const fetchProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase.from("profiles").select().eq("id", userId).single();
    if (error) {
      setErrorMessage(`Couldn't load profile: ${error.message}`);
      return;
    }
    setProfile(data as Profile);
  }, []);

  const fetchCourts = useCallback(async () => {
    const { data, error } = await supabase.from("courts").select().order("name");
    if (error) return setErrorMessage(`Couldn't load courts: ${error.message}`);
    setCourts((data ?? []) as Court[]);
  }, []);

  const fetchSlots = useCallback(async (month: Date) => {
    const { start, end } = monthRange(month);
    const { data, error } = await supabase
      .from("slots")
      .select("*, court:courts(*)")
      .gte("date", dateOnlyFromDate(start))
      .lt("date", dateOnlyFromDate(end))
      .order("date")
      .order("start_time");
    if (error) return setErrorMessage(`Couldn't load slots: ${error.message}`);
    setSlots((data ?? []) as Slot[]);
  }, []);

  const fetchBookings = useCallback(async () => {
    // `bookings` has two FKs to `profiles` (student_id, confirmed_by), so
    // the embed must be qualified by constraint name or PostgREST rejects
    // the query as ambiguous (PGRST201) — same gotcha as the iOS client.
    const { data, error } = await supabase
      .from("bookings")
      .select("*, slot:slots(*, court:courts(*)), student:profiles!bookings_student_id_fkey(*)")
      .order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load bookings: ${error.message}`);
    setBookings((data ?? []) as Booking[]);
  }, []);

  const fetchBlockedHours = useCallback(async (month: Date) => {
    const { start, end } = monthRange(month);
    const { data, error } = await supabase
      .from("blocked_hours")
      .select()
      .gte("date", dateOnlyFromDate(start))
      .lt("date", dateOnlyFromDate(end));
    if (error) return setErrorMessage(`Couldn't load blocked hours: ${error.message}`);
    setBlockedHours((data ?? []) as BlockedHour[]);
  }, []);

  const fetchNotifications = useCallback(async () => {
    const { data, error } = await supabase.from("notifications").select().order("created_at", { ascending: false });
    if (error) return setErrorMessage(`Couldn't load notifications: ${error.message}`);
    setNotifications((data ?? []) as AppNotification[]);
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchSlots(visibleMonth), fetchBookings(), fetchBlockedHours(visibleMonth), fetchNotifications()]);
  }, [fetchSlots, fetchBookings, fetchBlockedHours, fetchNotifications, visibleMonth]);

  const lastSignedInUserId = useRef<string | null>(null);
  const realtimeChannel = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const clearData = useCallback(() => {
    setProfile(null);
    setCourts([]);
    setSlots([]);
    setBookings([]);
    setBlockedHours([]);
    setNotifications([]);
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
        .on("postgres_changes", { event: "*", schema: "public", table: "slots" }, () => fetchSlots(visibleMonth))
        .on("postgres_changes", { event: "*", schema: "public", table: "blocked_hours" }, () => fetchBlockedHours(visibleMonth))
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
          () => fetchNotifications()
        )
        .subscribe();
      realtimeChannel.current = channel;
    },
    [fetchBookings, fetchSlots, fetchBlockedHours, fetchNotifications, visibleMonth]
  );

  const onSignedIn = useCallback(
    async (userId: string) => {
      await fetchProfile(userId);
      await Promise.all([fetchCourts(), fetchSlots(visibleMonth), fetchBookings(), fetchBlockedHours(visibleMonth), fetchNotifications()]);
      subscribeRealtime(userId);
    },
    [fetchProfile, fetchCourts, fetchSlots, fetchBookings, fetchBlockedHours, fetchNotifications, subscribeRealtime, visibleMonth]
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

  const signUp = useCallback(async (email: string, password: string, fullName: string, phone: string) => {
    setIsAuthBusy(true);
    setAuthErrorMessage(null);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { role: "student", full_name: fullName, phone } },
    });
    if (error) setAuthErrorMessage(error.message);
    setIsAuthBusy(false);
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
    async (slot: Slot) => {
      const { error } = await supabase.rpc("book_slot", { p_slot_id: slot.id });
      if (error) {
        setErrorMessage(`Couldn't book that slot: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
  );

  const bookLessonHours = useCallback(
    async (date: DateOnly, startHour: number, numHours: number, locationText: string) => {
      const { error } = await supabase.rpc("book_lesson_hours", {
        p_date: date,
        p_start_hour: startHour,
        p_num_hours: numHours,
        p_location_text: locationText,
      });
      if (error) {
        setErrorMessage(`Couldn't book that time: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
  );

  const cancelBooking = useCallback(
    async (booking: Booking) => {
      const { error } = await supabase.rpc("cancel_booking", { p_booking_id: booking.id });
      if (error) {
        setErrorMessage(`Couldn't cancel that booking: ${error.message}`);
        return false;
      }
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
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
      await Promise.all([fetchSlots(visibleMonth), fetchBookings()]);
      return true;
    },
    [fetchSlots, fetchBookings, visibleMonth]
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

  const hourAvailability = useCallback(
    (date: DateOnly, hour: number) => computeHourAvailability(date, hour, bookings, blockedHours),
    [bookings, blockedHours]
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
    bookings,
    blockedHours,
    notifications,
    visibleMonth,
    setVisibleMonth,
    selectedDate,
    setSelectedDate,
    isSignedIn,
    isCoach,
    unreadNotificationCount,
    signUp,
    signIn,
    signOut,
    refreshAll,
    markAllNotificationsRead,
    book,
    bookLessonHours,
    cancelBooking,
    approveBooking,
    rejectBooking,
    markBookingPaid,
    hourAvailability,
    bookableHourRange: BOOKABLE_HOUR_RANGE,
    lessonHourlyRate: LESSON_HOURLY_RATE,
  };

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error("useAppStore must be used within an AppStoreProvider");
  return ctx;
}
