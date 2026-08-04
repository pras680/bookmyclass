import SwiftUI

struct StringingNewRequestView: View {
    @EnvironmentObject var store: AppStore
    let onDone: () -> Void

    @State private var racket = ""
    @State private var string = ""
    @State private var tension = "50"
    @State private var notes = ""

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            GhostButton(title: "← Back", action: onDone)

            field(label: "Racket") { styledTextField("e.g. Wilson Pro Staff 97", text: $racket) }
            field(label: "String type") { styledTextField("e.g. Luxilon ALU Power", text: $string) }
            field(label: "Tension (lbs)") {
                styledTextField("50", text: $tension).keyboardType(.numberPad)
            }
            field(label: "Notes") {
                TextEditor(text: $notes)
                    .frame(minHeight: 90)
                    .padding(6)
                    .background(DS.Color.surface)
                    .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
            }

            PrimaryButton(title: "Submit", disabled: racket.isEmpty || string.isEmpty) {
                Task {
                    let success = await store.submitStringingRequest(racket: racket, string: string, tension: Int(tension) ?? 50, notes: notes)
                    if success { onDone() }
                }
            }
        }
    }

    private func styledTextField(_ placeholder: String, text: Binding<String>) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(DS.Color.surface)
            .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
    }

    private func field<Content: View>(label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            content()
        }
    }
}
