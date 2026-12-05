import SwiftUI

struct CategoryBadge: View {
    let category: Category
    var size: CGFloat = 38
    var body: some View {
        Image(systemName: category.symbol)
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(category.tint)
            .frame(width: size, height: size)
            .background(category.tint.opacity(0.18), in: Circle())
            .accessibilityHidden(true)
    }
}

extension Charge {
    var kind: Category { Category(rawValue: category) ?? Category.guess(category + " " + merchant) }
}

struct ChargeRow: View {
    let charge: Charge
    var body: some View {
        HStack(spacing: 12) {
            if charge.private == true {
                Image(systemName: "lock.fill").foregroundStyle(.secondary).frame(width: 38, height: 38).background(.gray.opacity(0.18), in: Circle())
            } else {
                CategoryBadge(category: charge.kind)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(charge.title).lineLimit(1)
                Text(charge.state.title).font(.footnote).foregroundStyle(charge.state.color)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(charge.amount.usd).monospacedDigit()
                    .foregroundStyle(charge.state == .personal ? .secondary : .primary)
                if let date = charge.date { Text(date.clock).font(.footnote).foregroundStyle(.secondary) }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// Newest day first, in the order the server sent the charges.
func byDay(_ charges: [Charge]) -> [(title: String, charges: [Charge])] {
    var out: [(title: String, charges: [Charge])] = []
    for c in charges.sorted(by: { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }) {
        let title = c.date?.dayTitle ?? "Earlier"
        if out.last?.title == title { out[out.count - 1].charges.append(c) } else { out.append((title, [c])) }
    }
    return out
}

struct AnswerButtons: View {
    @EnvironmentObject private var store: Store
    let charge: Charge
    @State private var busy: Bool?
    @State private var answered = 0

    var body: some View {
        HStack(spacing: 10) {
            button("Personal", work: false).buttonStyle(.bordered).tint(.gray)
            button("Work, pay me", work: true).buttonStyle(.borderedProminent)
        }
        .controlSize(.large)
        .buttonBorderShape(.capsule)
        .disabled(busy != nil)
        .sensoryFeedback(.impact, trigger: answered)
    }

    private func button(_ title: String, work: Bool) -> some View {
        Button {
            busy = work
            answered += 1
            Task {
                await store.answer(charge, work: work)
                busy = nil
            }
        } label: {
            Group {
                if busy == work { ProgressView() } else { Text(title).fontWeight(.semibold) }
            }
            .frame(maxWidth: .infinity)
        }
    }
}
