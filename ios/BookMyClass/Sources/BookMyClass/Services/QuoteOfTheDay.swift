import Foundation

/// A small offline, zero-dependency rotation — picked deterministically by
/// day-of-year so it's stable for the whole day and the same across
/// relaunches, without needing to persist which quote was already shown.
/// Mixes well-attested, correctly-attributed quotes with unattributed
/// generic coaching lines (deliberately not attributed to a real person —
/// misattributing a quote is worse than leaving it anonymous).
enum QuoteOfTheDay {
    struct Quote { let text: String; let author: String? }

    private static let quotes: [Quote] = [
        Quote(text: "It's not whether you get knocked down, it's whether you get up.", author: "Vince Lombardi"),
        Quote(text: "I've failed over and over and over again in my life and that is why I succeed.", author: "Michael Jordan"),
        Quote(text: "You miss 100% of the shots you don't take.", author: "Wayne Gretzky"),
        Quote(text: "Champions keep playing until they get it right.", author: "Billie Jean King"),
        Quote(text: "The harder you work, the luckier you get.", author: "Gary Player"),
        Quote(text: "Set your goals high, and don't stop till you get there.", author: "Bo Jackson"),
        Quote(text: "Obstacles don't have to stop you. If you run into a wall, figure out how to climb it, go through it, or work around it.", author: "Michael Jordan"),
        Quote(text: "Winning isn't everything, but wanting to win is.", author: "Vince Lombardi"),
        Quote(text: "Age is no barrier. It's a limitation you put on your mind.", author: "Jackie Joyner-Kersee"),
        Quote(text: "You have to expect things of yourself before you can do them.", author: "Michael Jordan"),
        Quote(text: "Never give up! Failure and rejection are only the first step to succeeding.", author: "Jim Valvano"),
        Quote(text: "Every champion was once a contender who refused to give up.", author: nil),
        Quote(text: "The racket is just a tool — the real game is played in the mind.", author: nil),
        Quote(text: "Small, consistent practice beats occasional bursts of effort every time.", author: nil),
        Quote(text: "A great serve starts with a calm mind.", author: nil),
        Quote(text: "Footwork first, everything else follows.", author: nil),
        Quote(text: "The best lesson is the one you show up for.", author: nil),
        Quote(text: "Discipline today, mastery tomorrow.", author: nil),
        Quote(text: "Every rally you lose is a lesson; every rally you win is a habit forming.", author: nil),
        Quote(text: "Consistency beats intensity when intensity isn't consistent.", author: nil),
    ]

    static var today: Quote {
        let dayOfYear = Calendar.current.ordinality(of: .day, in: .year, for: Date()) ?? 1
        return quotes[dayOfYear % quotes.count]
    }
}
