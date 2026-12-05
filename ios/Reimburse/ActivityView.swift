import SwiftUI

struct ActivityView: View {
    enum Filter: String, CaseIterable { case all = "All", paid = "Paid", open = "Open", personal = "Personal" }
    @EnvironmentObject private var store: Store
    @State private var filter = Filter.all
    @State private var search = ""

    private var shown: [Charge] {
        (store.me?.detail.charges ?? []).filter { c in
            let fits = switch filter {
            case .all: true
            case .paid: c.state == .paid || c.state == .approved
            case .open: c.state == .manager || c.state == .question || c.state == .checking
            case .personal: c.state == .personal
            }
            return fits && (search.isEmpty || c.merchant.localizedCaseInsensitiveContains(search))
        }
    }

    var body: some View {
        List {
            Section {
                Picker("Show", selection: $filter) {
                    ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }
            ForEach(byDay(shown), id: \.title) { day in
                Section {
                    ForEach(day.charges) { c in NavigationLink(value: c) { ChargeRow(charge: c) } }
                } header: {
                    HStack {
                        Text(day.title)
                        Spacer()
                        Text(day.charges.reduce(0) { $0 + $1.amount }.usd).monospacedDigit()
                    }
                }
            }
        }
        .overlay {
            if shown.isEmpty {
                if search.isEmpty { ContentUnavailableView("Nothing here", systemImage: "tray") }
                else { ContentUnavailableView.search(text: search) }
            }
        }
        .searchable(text: $search, prompt: "Merchant")
        .navigationTitle("Activity")
        .refreshable { await store.refresh() }
    }
}
