import SwiftUI

struct ChargeDetailView: View {
    @EnvironmentObject private var store: Store
    let charge: Charge

    /// The freshest copy, so an answer or a payment shows up while the page is open.
    private var current: Charge { store.me?.detail.charges.first { $0.id == charge.id } ?? charge }

    var body: some View {
        let c = current
        List {
            Section {
                VStack(spacing: 10) {
                    CategoryBadge(category: c.kind, size: 68)
                    Text(c.amount.usd).font(.system(size: 44, weight: .bold, design: .rounded)).minimumScaleFactor(0.6).lineLimit(1)
                    Text(c.merchant).font(.title3).multilineTextAlignment(.center)
                    Label(c.state.title, systemImage: c.state.symbol)
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .foregroundStyle(c.state.color)
                        .background(c.state.color.opacity(0.15), in: Capsule())
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
            if c.state == .question {
                Section("Was this for work?") { AnswerButtons(charge: c).padding(.vertical, 4) }
            }
            Section("Progress") {
                step("Charged", c.date, done: true)
                step(decision(c.state), c.decidedAt.flatMap(Date.init(server:)), done: c.state != .checking && c.state != .question)
                if c.state != .personal && c.state != .rejected {
                    step(c.state == .paid ? "Paid back \((c.amountPaid ?? c.amount).usd)" : "Payment", c.paidAt.flatMap(Date.init(server:)), done: c.state == .paid)
                }
            }
            if let reason = c.reason {
                Section("Why") {
                    Text(reason)
                    ForEach(c.signals ?? [], id: \.self) { s in
                        Label(s, systemImage: "checkmark").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Charge")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func decision(_ s: ChargeState) -> String {
        switch s {
        case .checking: "Checking"
        case .question: "Waiting for your answer"
        case .manager: "Sent to your manager"
        case .personal: "Marked personal"
        case .rejected: "Not covered by policy"
        case .paid, .approved: "Recognised as work"
        }
    }

    private func step(_ title: String, _ date: Date?, done: Bool) -> some View {
        LabeledContent {
            if done, let date { Text(date.clock) }
        } label: {
            Label {
                Text(title).foregroundStyle(done ? .primary : .secondary)
            } icon: {
                Image(systemName: done ? "checkmark.circle.fill" : "circle.dotted").foregroundStyle(done ? .green : .secondary)
            }
        }
    }
}
