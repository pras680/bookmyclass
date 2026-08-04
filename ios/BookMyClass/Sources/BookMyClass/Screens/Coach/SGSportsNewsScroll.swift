import SwiftUI
import UIKit

/// Horizontal scroll of trending SG sports headlines — see
/// SGSportsNewsService. Unlike a purely "additive, hide on failure" widget,
/// this always renders *something* (loading, content, or a visible retry
/// state) rather than silently disappearing — a landing-page feature that
/// can vanish without a trace is indistinguishable from one that was never
/// built, which defeats the point of it being here.
struct SGSportsNewsScroll: View {
    private enum LoadState { case loading, loaded([NewsItem]), empty }
    @State private var state: LoadState = .loading

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s2) {
            HStack(spacing: 6) {
                Text("🔥").font(.system(size: 13))
                SectionKicker(text: "Trending in SG sports")
            }

            switch state {
            case .loading:
                HStack(spacing: DS.Space.s2) {
                    ForEach(0..<2, id: \.self) { _ in
                        Rectangle()
                            .fill(DS.Color.surface)
                            .frame(width: 180, height: 64)
                            .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
                    }
                }
            case .empty:
                Card {
                    Text("Couldn't load news right now.").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                    GhostButton(title: "Try again") { Task { await load() } }
                }
            case .loaded(let items):
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: DS.Space.s2) {
                        ForEach(items) { item in
                            Button {
                                if let link = item.link { UIApplication.shared.open(link) }
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(item.title)
                                        .font(DS.Font.body(12, weight: .semibold))
                                        .foregroundStyle(DS.Color.text)
                                        .multilineTextAlignment(.leading)
                                        .lineLimit(3)
                                    if let source = item.source {
                                        Text(source.uppercased())
                                            .font(DS.Font.body(9, weight: .semibold))
                                            .tracking(0.5)
                                            .foregroundStyle(DS.Color.accent)
                                    }
                                }
                                .padding(DS.Space.s2)
                                .frame(width: 180, alignment: .topLeading)
                                .background(DS.Color.surface)
                                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
                            }
                        }
                    }
                }
            }
        }
        .task { await load() }
    }

    private func load() async {
        state = .loading
        let items = await SGSportsNewsService.fetchTrending()
        state = items.isEmpty ? .empty : .loaded(items)
    }
}
