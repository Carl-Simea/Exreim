import SwiftUI

struct Employee: Codable, Identifiable, Hashable { let id: String; let name: String }

struct Charge: Codable, Identifiable, Hashable {
    let id: String
    let merchant: String
    let category: String
    let amount: Double
    var status: String
    var reason: String?
    var timestamp: String?
    var signals: [String]?
    var decidedAt: String?
    var paidAt: String?
    var amountPaid: Double?
    /// sealed personal charge: the server keeps where and what to itself
    var `private`: Bool?
    var title: String { `private` == true ? "Private charge" : merchant }

    var state: ChargeState { paidAt != nil ? .paid : ChargeState(status) }
    var date: Date? { timestamp.flatMap(Date.init(server:)) }
}

enum ChargeState {
    case paid, approved, manager, question, rejected, personal, checking

    init(_ status: String) {
        switch status {
        case "paid": self = .paid
        case "work": self = .approved
        case "needs_approval": self = .manager
        case "unsure": self = .question
        case "rejected": self = .rejected
        case "personal": self = .personal
        default: self = .checking
        }
    }

    var title: String {
        switch self {
        case .paid: "Paid back"
        case .approved: "Approved"
        case .manager: "With manager"
        case .question: "Needs your answer"
        case .rejected: "Not covered"
        case .personal: "Personal"
        case .checking: "Checking"
        }
    }

    var color: Color {
        switch self {
        case .paid, .approved: .green
        case .manager: .blue
        case .question: .yellow
        case .rejected: .red
        case .personal, .checking: .secondary
        }
    }

    var symbol: String {
        switch self {
        case .paid: "checkmark.circle.fill"
        case .approved: "checkmark.circle"
        case .manager: "person.badge.clock.fill"
        case .question: "questionmark.circle.fill"
        case .rejected: "xmark.circle.fill"
        case .personal: "person.fill"
        case .checking: "clock"
        }
    }
}

struct Detail: Codable {
    let employee: Employee
    var paidToday: Double
    var paidTotal: Double
    var pending: [Charge]
    var charges: [Charge]
}

struct WaitingReceipt: Codable, Identifiable, Hashable {
    let transactionId: String
    let merchant: String
    let amount: Double
    var id: String { transactionId }
}

struct Me: Codable {
    let employees: [Employee]
    var detail: Detail
    var waitingReceipts: [WaitingReceipt]
}

struct ReceiptLine: Codable { let name: String; let quantity: Double?; let price: Double }

struct ParsedReceipt: Codable {
    var merchant: String
    var total: Double?
    var tax: Double?
    var tip: Double?
    var items: [ReceiptLine]
}

struct ScanResponse: Codable {
    let scanId: String
    let source: String
    let receipt: ParsedReceipt
    let warnings: [String]
}

struct ExpenseRequest: Codable {
    struct Line: Codable { let name: String; let quantity: Double; let price: Double }
    let requestId: String
    let employeeId: String
    let transactionId: String?
    let scanId: String?
    let merchant: String
    let category: String
    let items: [Line]
    let tax: Double
    let tip: Double
}

struct ExpenseResponse: Codable {
    let status: String
    let total: Double
    let approved: Double
    let message: String
}

enum Category: String, CaseIterable, Identifiable {
    case restaurant, rideshare, office_supplies, hotel, other
    var id: String { rawValue }
    var title: String {
        switch self {
        case .restaurant: "Meals"
        case .rideshare: "Transport"
        case .office_supplies: "Supplies"
        case .hotel: "Hotel"
        case .other: "Other"
        }
    }

    var symbol: String {
        switch self {
        case .restaurant: "fork.knife"
        case .rideshare: "car.fill"
        case .office_supplies: "paperclip"
        case .hotel: "bed.double.fill"
        case .other: "creditcard.fill"
        }
    }

    var tint: Color {
        switch self {
        case .restaurant: .orange
        case .rideshare: .blue
        case .office_supplies: .mint
        case .hotel: .indigo
        case .other: .gray
        }
    }

    static func guess(_ text: String) -> Category {
        let t = text.lowercased()
        func has(_ words: [String]) -> Bool { words.contains { t.contains($0) } }
        if has(["hotel", "lodging", "inn ", "marriott", "hilton", "airbnb"]) { return .hotel }
        if has(["uber", "lyft", "taxi", "ride", "transit", "parking", "shell", "mta", "amtrak"]) { return .rideshare }
        if has(["staples", "office", "supplies", "depot", "fedex", "pharm", "cvs", "walgreens"]) { return .office_supplies }
        if has(["restaurant", "diner", "cafe", "café", "coffee", "pizza", "grill", "kitchen", "salad", "sweetgreen", "starbucks", "bar ", "deli", "bakery", "meal"]) { return .restaurant }
        return .other
    }
}

extension Date {
    init?(server s: String) {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { self = d; return }
        f.formatOptions = [.withInternetDateTime]
        guard let d = f.date(from: s) else { return nil }
        self = d
    }

    var dayTitle: String {
        if Calendar.current.isDateInToday(self) { return "Today" }
        if Calendar.current.isDateInYesterday(self) { return "Yesterday" }
        return formatted(.dateTime.weekday(.wide).month(.abbreviated).day().locale(Locale(identifier: "en_US")))
    }

    var clock: String { formatted(.dateTime.hour().minute().locale(Locale(identifier: "en_US"))) }
}

extension Double {
    var usd: String { formatted(.currency(code: "USD").locale(Locale(identifier: "en_US"))) }
}
