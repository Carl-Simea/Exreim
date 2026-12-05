import PhotosUI
import SwiftUI

struct DraftLine: Identifiable {
    let id = UUID()
    var name: String
    var price: Double?
    var complete: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && (price ?? 0) > 0 }
}

struct ReceiptView: View {
    private enum Step { case start, reading, edit }
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    let waiting: WaitingReceipt?

    @State private var step = Step.start
    @State private var image: UIImage?
    @State private var merchant = ""
    @State private var category = Category.restaurant
    @State private var lines: [DraftLine] = []
    @State private var tax: Double?
    @State private var tip: Double?
    @State private var printedTotal: Double?
    @State private var scanId: String?
    @State private var note: String?
    @State private var failure: String?
    @State private var sending = false
    @State private var camera = false
    @State private var zoom = false
    @State private var discard = false
    @State private var photo: PhotosPickerItem?
    @State private var result: ExpenseResponse?
    @State private var requestId = UUID().uuidString
    @FocusState private var focused: UUID?

    private var total: Double { lines.compactMap(\.price).reduce(0, +) + (tax ?? 0) + (tip ?? 0) }
    private var missing: String? {
        if merchant.trimmingCharacters(in: .whitespaces).isEmpty { return "Add the shop name" }
        if lines.isEmpty { return "Add at least one item" }
        if !lines.allSatisfy(\.complete) { return "Every item needs a name and a price" }
        return nil
    }
    private var dirty: Bool { result == nil && step == .edit }

    var body: some View {
        NavigationStack {
            Group {
                if let result { ResultView(result: result) { dismiss() } }
                else {
                    switch step {
                    case .start: start
                    case .reading: reading
                    case .edit: editor
                    }
                }
            }
            .navigationTitle(result != nil ? "" : waiting == nil ? "Cash receipt" : "Card receipt")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if result == nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { if dirty { discard = true } else { dismiss() } }
                            .confirmationDialog("Discard this receipt?", isPresented: $discard, titleVisibility: .visible) {
                                Button("Discard", role: .destructive) { dismiss() }
                            }
                    }
                }
            }
        }
        .interactiveDismissDisabled(dirty || sending)
        .onAppear {
            if let waiting, merchant.isEmpty {
                merchant = waiting.merchant
                category = .guess(waiting.merchant)
            }
        }
        .fullScreenCover(isPresented: $camera) {
            DocumentCamera { shot in
                camera = false
                if let shot { read(shot) }
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $zoom) {
            if let image {
                ScrollView { Image(uiImage: image).resizable().scaledToFit().padding() }.presentationDragIndicator(.visible)
            }
        }
        .onChange(of: photo) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self), let picked = UIImage(data: data) { read(picked) }
                else { failure = "That photo could not be opened." }
                photo = nil
            }
        }
    }

    private var start: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "doc.viewfinder").font(.system(size: 72, weight: .light)).foregroundStyle(.tint)
            Text("Add your receipt").font(.title.bold())
            Group {
                if let waiting { Text("For your \(waiting.amount.usd) card payment at \(waiting.merchant).") }
                else { Text("We read the items. You check them. A manager approves cash.") }
            }
            .multilineTextAlignment(.center).foregroundStyle(.secondary)
            if let failure { Text(failure).font(.footnote).foregroundStyle(.orange) }
            Spacer()
            if DocumentCamera.available {
                Button { camera = true } label: { wide("Scan with camera", "camera.fill") }.buttonStyle(.glassProminent)
            }
            PhotosPicker(selection: $photo, matching: .images) { wide("Choose a photo", "photo") }.buttonStyle(.glass)
            Button("Enter by hand") { step = .edit; addLine() }.padding(.top, 4)
        }
        .controlSize(.large)
        .padding(24)
    }

    private func wide(_ title: String, _ symbol: String) -> some View {
        Label(title, systemImage: symbol).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
    }

    private var reading: some View {
        VStack(spacing: 20) {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .overlay {
                        GeometryReader { g in
                            PhaseAnimator([0.0, 1.0]) { p in
                                Rectangle().fill(.tint).frame(height: 3).shadow(color: .blue, radius: 8).offset(y: p * (g.size.height - 3))
                            } animation: { _ in .easeInOut(duration: 1.1) }
                        }
                    }
                    .frame(maxHeight: 420)
            }
            ProgressView("Reading your receipt")
        }
        .padding(24)
    }

    private var editor: some View {
        Form {
            if image != nil || note != nil {
                Section {
                    HStack(spacing: 14) {
                        if let image {
                            Button { zoom = true } label: {
                                Image(uiImage: image).resizable().scaledToFill().frame(width: 52, height: 68).clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Show receipt photo")
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            if let note { Text(note).font(.subheadline) }
                            Button("Start over", action: reset).font(.subheadline).buttonStyle(.borderless)
                        }
                    }
                }
            }
            if let failure {
                Section { Label(failure, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
            }
            if let waiting {
                Section { LabeledContent("Card payment", value: waiting.amount.usd) }
            }
            Section {
                TextField("Shop or restaurant", text: $merchant).font(.headline)
                Picker("Category", selection: $category) {
                    ForEach(Category.allCases) { Text($0.title).tag($0) }
                }
            }
            Section {
                ForEach($lines) { $line in
                    HStack {
                        TextField("Item", text: $line.name).focused($focused, equals: line.id)
                        MoneyField(value: $line.price).frame(width: 90)
                    }
                    .swipeActions {
                        Button("Delete", systemImage: "trash", role: .destructive) { remove(line.id) }
                    }
                }
                Button("Add item", systemImage: "plus.circle.fill", action: addLine)
            } header: {
                Text("Items (\(lines.count))")
            } footer: {
                if !lines.isEmpty { Text("Swipe left on an item to delete it.") }
            }
            Section {
                LabeledContent("Tax") { MoneyField(value: $tax) }
                LabeledContent("Tip") { MoneyField(value: $tip) }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
            }
        }
        .safeAreaInset(edge: .bottom) { footer }
    }

    private var footer: some View {
        VStack(spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Total").font(.headline)
                Spacer()
                Text(total.usd).font(.title2.bold()).monospacedDigit().contentTransition(.numericText(value: total)).animation(.snappy, value: total)
            }
            if let printedTotal, printedTotal > 0, abs(printedTotal - total) >= 0.01 {
                Label("The receipt says \(printedTotal.usd). Check the items.", systemImage: "exclamationmark.circle.fill")
                    .font(.footnote).foregroundStyle(.yellow)
            } else if printedTotal != nil {
                Label("Matches the receipt total", systemImage: "checkmark.circle.fill").font(.footnote).foregroundStyle(.green)
            }
            Button(action: submit) {
                Group {
                    if sending { ProgressView() }
                    else { Text(missing ?? (waiting == nil ? "Send to manager" : "Submit receipt")).font(.headline) }
                }
                .frame(maxWidth: .infinity).padding(.vertical, 4)
            }
            .buttonStyle(.glassProminent)
            .controlSize(.large)
            .disabled(missing != nil || sending)
        }
        .padding(16)
        .background(Color(white: 0.15), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(.white.opacity(0.08)))
        .padding(.horizontal, 12)
        .padding(.bottom, 4)
    }

    private func addLine() {
        let line = DraftLine(name: "", price: nil)
        lines.append(line)
        Task { try? await Task.sleep(for: .milliseconds(250)); focused = line.id }
    }

    private func remove(_ id: UUID) {
        withAnimation { lines.removeAll { $0.id == id } }
    }

    private func reset() {
        withAnimation {
            step = .start
            image = nil; lines = []; tax = nil; tip = nil; printedTotal = nil; scanId = nil; note = nil; failure = nil
            if waiting == nil { merchant = "" }
        }
    }

    /// Server vision when it is really configured, otherwise text recognition on the phone.
    private func read(_ shot: UIImage) {
        let small = shot.scaled(maxSide: 1600)
        image = small
        failure = nil
        note = nil
        step = .reading
        Task {
            if let jpeg = small.jpegData(compressionQuality: 0.7), let scan = try? await store.scan(jpeg: jpeg), scan.source == "gemini" {
                apply(scan.receipt, scanId: scan.scanId, note: scan.warnings.first ?? "Please check the items.")
                return
            }
            let local = await ReceiptReader.read(small)
            apply(local, scanId: nil, note: local.items.isEmpty ? nil : "Read on your iPhone. Please check the items.")
            if local.items.isEmpty {
                failure = "No items could be read. Add them by hand or start over."
                addLine()
            }
        }
    }

    private func apply(_ r: ParsedReceipt, scanId: String?, note: String?) {
        if waiting == nil {
            merchant = r.merchant
            category = .guess(r.merchant + " " + r.items.map(\.name).joined(separator: " "))
        }
        lines = r.items.filter { $0.price > 0 }.map { DraftLine(name: $0.name, price: $0.price) }
        tax = r.tax
        tip = r.tip
        printedTotal = r.total
        self.scanId = scanId
        self.note = note
        withAnimation { step = .edit }
    }

    private func submit() {
        sending = true
        failure = nil
        let expense = ExpenseRequest(
            requestId: requestId, employeeId: store.employeeId, transactionId: waiting?.transactionId, scanId: scanId,
            merchant: merchant, category: category.rawValue,
            items: lines.map { .init(name: $0.name, quantity: 1, price: $0.price ?? 0) },
            tax: tax ?? 0, tip: tip ?? 0)
        Task {
            defer { sending = false }
            do {
                let answer = try await store.submit(expense)
                withAnimation { result = answer }
            } catch { failure = error.localizedDescription }
        }
    }
}

/// Updates on every keystroke (Submit never sends a stale price) and accepts "4.50" and "4,50".
struct MoneyField: View {
    @Binding var value: Double?
    @State private var text = ""

    private func number(_ s: String) -> Double? { Double(s.replacingOccurrences(of: ",", with: ".")) }
    private func shown(_ v: Double?) -> String { v.map { String(format: "%.2f", $0) } ?? "" }

    var body: some View {
        TextField("0.00", text: $text)
            .keyboardType(.decimalPad)
            .multilineTextAlignment(.trailing)
            .monospacedDigit()
            .onAppear { text = shown(value) }
            .onChange(of: text) { _, new in value = number(new) }
            .onChange(of: value) { _, new in if number(text) != new { text = shown(new) } }
    }
}

struct ResultView: View {
    let result: ExpenseResponse
    let done: () -> Void
    @State private var shown = false

    private var look: (String, String, Color) {
        switch result.status {
        case "paid": ("checkmark.circle.fill", "Paid back", .green)
        case "needs_approval": ("person.badge.clock.fill", "With your manager", .blue)
        case "rejected": ("xmark.circle.fill", "Not covered", .red)
        case "failed": ("exclamationmark.triangle.fill", "Payment failed", .orange)
        default: ("checkmark.circle", "Already submitted", .gray)
        }
    }

    var body: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: look.0).font(.system(size: 84)).foregroundStyle(look.2).symbolEffect(.bounce, value: shown)
            Text(look.1).font(.title.bold())
            Text(result.approved.usd).font(.system(size: 44, weight: .bold, design: .rounded))
            Text("covered of \(result.total.usd)").foregroundStyle(.secondary)
            Text(result.message).multilineTextAlignment(.center).foregroundStyle(.secondary).padding(.top, 6)
            Spacer()
            Button(action: done) { Text("Done").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4) }
                .buttonStyle(.glassProminent).controlSize(.large)
        }
        .padding(24)
        .onAppear { shown = true }
        .sensoryFeedback(result.status == "rejected" || result.status == "failed" ? .error : .success, trigger: shown)
    }
}
