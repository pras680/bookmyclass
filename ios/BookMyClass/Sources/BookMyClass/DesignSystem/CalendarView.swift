import SwiftUI

/// A flat, 0px-radius month-grid calendar matching the Modernist system —
/// used on Student Book and Coach Schedule instead of native DatePicker,
/// which brings its own rounded/blue-tinted chrome.
struct MonthCalendarView: View {
    @Binding var visibleMonth: Date   // any date within the shown month
    @Binding var selectedDate: Date
    /// Dates (local, startOfDay) that should show a dot — e.g. days with open slots.
    var markedDates: Set<Date> = []
    /// When set, the calendar switches to multi-select: tapping a day toggles
    /// it in/out of this set instead of moving `selectedDate` (which is then
    /// unused — callers still supply it since @Binding can't itself be
    /// optional, but any placeholder value works). Used by Coach → Schedule's
    /// "Block Days" flow, where the coach picks several days at once.
    var multiSelectedDates: Binding<Set<Date>>? = nil

    private let calendar = Calendar.current

    var body: some View {
        VStack(spacing: DS.Space.s2) {
            header
            weekdayRow
            grid
        }
    }

    private var header: some View {
        HStack {
            Button { shiftMonth(-1) } label: {
                Text("←").font(DS.Font.heading(15))
            }
            Spacer()
            Text(monthLabel).font(DS.Font.heading(15))
            Spacer()
            Button { shiftMonth(1) } label: {
                Text("→").font(DS.Font.heading(15))
            }
        }
        .foregroundStyle(DS.Color.text)
    }

    private var weekdayRow: some View {
        HStack(spacing: 0) {
            ForEach(shortWeekdaySymbols, id: \.self) { symbol in
                Text(symbol)
                    .font(DS.Font.body(10, weight: .semibold))
                    .foregroundStyle(DS.Color.textMuted)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private var grid: some View {
        let days = daysInGrid()
        let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
        return LazyVGrid(columns: columns, spacing: 4) {
            ForEach(days, id: \.self) { day in
                if let day {
                    dayCell(day)
                } else {
                    Color.clear.frame(height: 36)
                }
            }
        }
    }

    private func dayCell(_ day: Date) -> some View {
        let normalizedDay = calendar.startOfDay(for: day)
        let isSelected = multiSelectedDates?.wrappedValue.contains(normalizedDay)
            ?? calendar.isDate(day, inSameDayAs: selectedDate)
        let isToday = calendar.isDateInToday(day)
        let isMarked = markedDates.contains(normalizedDay)

        return Button {
            if let multiSelectedDates {
                if multiSelectedDates.wrappedValue.contains(normalizedDay) {
                    multiSelectedDates.wrappedValue.remove(normalizedDay)
                } else {
                    multiSelectedDates.wrappedValue.insert(normalizedDay)
                }
            } else {
                selectedDate = day
            }
        } label: {
            VStack(spacing: 2) {
                Text(dayNumber(day)).font(DS.Font.body(13, weight: isToday ? .bold : .regular))
                Circle()
                    .fill(isMarked ? DS.Color.accent : .clear)
                    .frame(width: 4, height: 4)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 36)
        }
        .foregroundStyle(isSelected ? DS.Color.bg : DS.Color.text)
        .background(isSelected ? (multiSelectedDates != nil ? DS.Color.accent : DS.Color.neutral900) : (isToday ? DS.Color.surface : .clear))
    }

    private func shiftMonth(_ delta: Int) {
        if let newMonth = calendar.date(byAdding: .month, value: delta, to: visibleMonth) {
            visibleMonth = newMonth
        }
    }

    private var monthLabel: String {
        let f = DateFormatter(); f.dateFormat = "MMMM yyyy"
        return f.string(from: visibleMonth)
    }

    private var shortWeekdaySymbols: [String] {
        let symbols = calendar.veryShortWeekdaySymbols
        let firstWeekday = calendar.firstWeekday
        return Array(symbols[(firstWeekday - 1)...] + symbols[..<(firstWeekday - 1)])
    }

    private func dayNumber(_ date: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "d"
        return f.string(from: date)
    }

    /// Returns a 7-per-row grid of dates for the visible month, padded with
    /// `nil` for the leading/trailing blanks so the grid aligns under weekday headers.
    private func daysInGrid() -> [Date?] {
        guard let monthInterval = calendar.dateInterval(of: .month, for: visibleMonth) else { return [] }
        let firstOfMonth = monthInterval.start
        let weekdayOfFirst = calendar.component(.weekday, from: firstOfMonth)
        let leadingBlanks = (weekdayOfFirst - calendar.firstWeekday + 7) % 7

        var days: [Date?] = Array(repeating: nil, count: leadingBlanks)
        var cursor = firstOfMonth
        while cursor < monthInterval.end {
            days.append(cursor)
            cursor = calendar.date(byAdding: .day, value: 1, to: cursor)!
        }
        while days.count % 7 != 0 {
            days.append(nil)
        }
        return days
    }
}
