import { useMemo, useState } from "react";
import { bookingStatusDisplayName, displayDate, displayTime, isBookingCancellable, isSlotPast, slotLocationDisplay, type Booking } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Student/BookingsView.swift.
/// Reschedule isn't ported yet — cancel only.
export function BookingsScreen() {
  const { bookings, cancelBooking } = useAppStore();
  const [busyId, setBusyId] = useState<string | null>(null);

  const upcoming = useMemo(
    () => bookings.filter((b) => (b.status === "pending" || b.status === "confirmed") && !isSlotPast(b.slot ?? { date: "", start_time: "" })),
    [bookings]
  );
  const past = useMemo(
    () =>
      bookings.filter(
        (b) => b.status === "cancelled" || b.status === "completed" || isSlotPast(b.slot ?? { date: "9999-12-31", start_time: "00:00:00" })
      ),
    [bookings]
  );

  async function onCancel(booking: Booking) {
    setBusyId(booking.id);
    await cancelBooking(booking);
    setBusyId(null);
  }

  function BookingCard({ booking }: { booking: Booking }) {
    const slot = booking.slot;
    const cancellable = isBookingCancellable(booking);
    return (
      <div className="card">
        <div className="row-between">
          <div>
            {slot && (
              <p className="card-title">
                {displayDate(slot.date)} · {displayTime(slot.start_time)}
              </p>
            )}
            <span className="text-muted">{slot?.type === "clinic" ? "Group clinic" : "Private lesson"}</span>
            {slot && slotLocationDisplay(slot) && <div className="text-muted">{slotLocationDisplay(slot)}</div>}
          </div>
          <div className="stack-end">
            <p className="card-title">${booking.price}</p>
            <span className="tag tag-neutral">{bookingStatusDisplayName[booking.status]}</span>
          </div>
        </div>
        {(booking.status === "pending" || booking.status === "confirmed") && (
          <div>
            {cancellable ? (
              <button className="btn btn-secondary" disabled={busyId === booking.id} onClick={() => onCancel(booking)}>
                {busyId === booking.id ? "Cancelling…" : "Cancel booking"}
              </button>
            ) : (
              <span className="tag tag-outline">Within 24h</span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <p className="card-title">Upcoming</p>
      {upcoming.length === 0 && <span className="text-muted">No upcoming bookings.</span>}
      {upcoming.map((b) => (
        <BookingCard key={b.id} booking={b} />
      ))}

      <p className="card-title">Past</p>
      {past.length === 0 && <span className="text-muted">Nothing here yet.</span>}
      {past.map((b) => (
        <BookingCard key={b.id} booking={b} />
      ))}
    </>
  );
}
