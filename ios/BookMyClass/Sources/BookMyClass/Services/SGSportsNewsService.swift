import Foundation

struct NewsItem: Identifiable, Hashable {
    let id = UUID()
    let title: String
    let link: URL?
    let source: String?
}

/// Fetches "trending in SG sports" headlines from Google News' public RSS
/// search endpoint — no API key or account needed. The feed's actual shape
/// (`<item><title>Headline - Source</title><link>…</link></item>`) was
/// confirmed with a live `curl` fetch during implementation, matching what
/// `RSSParser` below expects.
enum SGSportsNewsService {
    static func fetchTrending(limit: Int = 8) async -> [NewsItem] {
        guard let url = feedURL else {
            print("SGSportsNewsService: couldn't construct feed URL")
            return []
        }
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                print("SGSportsNewsService: unexpected HTTP status \(http.statusCode)")
                return []
            }
            let items = RSSParser().parse(data)
            if items.isEmpty {
                print("SGSportsNewsService: fetched \(data.count) bytes but parsed 0 items — feed shape may have changed")
            }
            return Array(items.prefix(limit))
        } catch {
            // Offline, timeout, DNS failure, etc. — the news section just
            // doesn't render (see SGSportsNewsScroll); this print is only
            // for diagnosing "why is the news section empty" during testing.
            print("SGSportsNewsService: fetch failed — \(error.localizedDescription)")
            return []
        }
    }

    /// Built via URLComponents (not a hand-assembled string) so query values
    /// — including the colon in "when:3d" and "SG:en" — are percent-encoded
    /// correctly. A hand-built `URL(string:)!` here would force-unwrap-crash
    /// the whole app if it ever failed to parse; this can only return nil.
    private static var feedURL: URL? {
        var components = URLComponents(string: "https://news.google.com/rss/search")
        components?.queryItems = [
            URLQueryItem(name: "q", value: "sports singapore when:3d"),
            URLQueryItem(name: "hl", value: "en-SG"),
            URLQueryItem(name: "gl", value: "SG"),
            URLQueryItem(name: "ceid", value: "SG:en"),
        ]
        return components?.url
    }
}

/// Minimal RSS <item> extractor (title + link only — that's all this needs).
/// Google News titles arrive as "Headline - Source Name"; split that off so
/// the source can be shown as a separate, smaller caption.
private final class RSSParser: NSObject, XMLParserDelegate {
    private var items: [NewsItem] = []
    private var currentElement = ""
    private var currentTitle = ""
    private var currentLink = ""
    private var insideItem = false

    func parse(_ data: Data) -> [NewsItem] {
        let parser = XMLParser(data: data)
        parser.delegate = self
        parser.parse()
        return items
    }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String]) {
        currentElement = elementName
        if elementName == "item" {
            insideItem = true
            currentTitle = ""
            currentLink = ""
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        guard insideItem else { return }
        if currentElement == "title" { currentTitle += string }
        if currentElement == "link" { currentLink += string }
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        guard elementName == "item" else { return }
        insideItem = false
        let title = currentTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }

        let parts = title.components(separatedBy: " - ")
        let headline = parts.count > 1 ? parts.dropLast().joined(separator: " - ") : title
        let source = parts.count > 1 ? parts.last : nil
        let link = URL(string: currentLink.trimmingCharacters(in: .whitespacesAndNewlines))
        items.append(NewsItem(title: headline, link: link, source: source))
    }
}
