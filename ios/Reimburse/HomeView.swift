import SwiftUI

struct ReceiptTarget: Identifiable {
    let id = UUID()
    let waiting: WaitingReceipt?
}

struct HomeView: View {
    @EnvironmentObject private var store: Store
    @Environment(\.scenePhase) private var phase
    @State private var target: ReceiptTarget?
    @State private var settings = false

    var body: some View {
        NavigationStack {
            Group {
                if let me = store.me { list(me) } else { empty }
            }
            .navigationTitle(store.me.map { "Hi, " + ($0.detail.employee.name.split(separator: " ").first.map(String.init) ?? "there") } ?? "Reimburse")
            .toolbar {
                Button("Settings", systemImage: "person.crop.circle") { settings = true }
            }
            .navigationDestination(for: Charge.self) { ChargeDetailView(charge: $0) }
            .sheet(item: $target) { ReceiptView(waiting: $0.waiting) }
            .sheet(isPresented: $settings) { SettingsView() }
        }
        .task(id: "\(store.source)|\(phase == .active)") {
            while phase == .active && !Task.isCancelled {
                await store.refresh()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    @ViewBuilder private var empty: some View {
        if let error = store.error {
            ContentUnavailableView {
                Label("Can't load your expenses", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error)
            } actions: {
                Button("Server settings") { settings = true }.buttonStyle(.borderedProminent)
                Button("Look around with sample data") { store.sample = true }
                Button("Scan a receipt") { target = ReceiptTarget(waiting: nil) }
            }
        } else {
            ProgressView("Loading")
        }
    }

    private func list(_ me: Me) -> some View {
        let needs = me.detail.pending.count + me.waitingReceipts.count
        return List {
            if store.sample {
                Section {
                    HStack {
                        Label("Sample data. Nothing is sent.", systemImage: "eye")
                        Spacer()
                        Button("Exit") { store.sample = false }.buttonStyle(.borderless)
                    }
                    .font(.footnote)
                    .listRowBackground(Color.yellow.opacity(0.14))
                }
            } else if let error = store.error {
                Section { Label(error, systemImage: "wifi.exclamationmark").font(.footnote).foregroundStyle(.orange) }
            }
            Section {
                hero(me, needs: needs)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            if needs > 0 {
                Section("Needs you") {
                    ForEach(me.detail.pending) { charge in
                        VStack(alignment: .leading, spacing: 12) {
                            NavigationLink(value: charge) { ChargeRow(charge: charge) }
                            if let reason = charge.reason { Text(reason).font(.subheadline).foregroundStyle(.secondary) }
                            AnswerButtons(charge: charge)
                        }
                        .padding(.vertical, 4)
                    }
                    ForEach(me.waitingReceipts) { w in
                        Button { target = ReceiptTarget(waiting: w) } label: {
                            HStack(spacing: 12) {
                                CategoryBadge(category: .guess(w.merchant))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(w.merchant).foregroundStyle(.primary)
                                    Text("Add the receipt").font(.footnote)
                                }
                                Spacer()
                                Text(w.amount.usd).monospacedDigit().foregroundStyle(.primary)
                                Image(systemName: "camera.fill")
                            }
                        }
                    }
                }
            }
            if me.detail.charges.isEmpty {
                Section { ContentUnavailableView("No charges yet", systemImage: "tray", description: Text("Card payments and receipts show up here.")) }
            } else {
                ForEach(byDay(Array(me.detail.charges.prefix(8))), id: \.title) { day in
                    Section(day.title) {
                        ForEach(day.charges) { c in NavigationLink(value: c) { ChargeRow(charge: c) } }
                    }
                }
                Section {
                    NavigationLink { ActivityView() } label: { Label("All activity", systemImage: "list.bullet") }
                }
            }
        }
        .listStyle(.insetGrouped)
        .contentMargins(.top, 0, for: .scrollContent)
        .animation(.snappy, value: me.detail.pending)
        .animation(.snappy, value: me.waitingReceipts)
        .refreshable { await store.refresh() }
        .safeAreaInset(edge: .bottom) {
            Button { target = ReceiptTarget(waiting: nil) } label: {
                Label("New receipt", systemImage: "camera.fill").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
            }
            .buttonStyle(.glassProminent)
            .controlSize(.large)
            .padding(.horizontal, 24)
            .padding(.bottom, 8)
            .padding(.top, 16)
            .background(LinearGradient(colors: [.black.opacity(0), .black.opacity(0.95)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        }
    }

    private func hero(_ me: Me, needs: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Paid back today").font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.75))
            Text(me.detail.paidToday.usd)
                .font(.system(size: 50, weight: .bold, design: .rounded))
                .minimumScaleFactor(0.5).lineLimit(1)
                .contentTransition(.numericText(value: me.detail.paidToday))
                .animation(.snappy, value: me.detail.paidToday)
            HStack {
                Text("\(me.detail.paidTotal.usd) in 60 days")
                Spacer()
                Label(needs == 0 ? "All done" : "\(needs) need you", systemImage: needs == 0 ? "checkmark.circle.fill" : "bell.badge.fill")
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(.white.opacity(0.85))
            .padding(.top, 8)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(colors: [Color(red: 0.05, green: 0.45, blue: 0.30), Color(red: 0.03, green: 0.22, blue: 0.26)],
                           startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
