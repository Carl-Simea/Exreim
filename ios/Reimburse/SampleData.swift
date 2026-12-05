import Foundation

/// Invented data so the app can be looked at without a server. Always shown with a banner.
enum Sample {
    private static func ago(_ minutes: Double) -> String {
        ISO8601DateFormatter().string(from: Date().addingTimeInterval(-minutes * 60))
    }

    private static func charge(_ id: String, _ merchant: String, _ category: String, _ amount: Double, _ status: String,
                               _ minutes: Double, _ reason: String, _ signals: [String] = []) -> Charge {
        Charge(id: id, merchant: merchant, category: category, amount: amount, status: status, reason: reason,
               timestamp: ago(minutes), signals: signals, decidedAt: ago(minutes - 0.05),
               paidAt: status == "paid" ? ago(minutes - 0.1) : nil, amountPaid: status == "paid" ? amount : nil)
    }

    static func me() -> Me {
        let maya = Employee(id: "emp_maya", name: "Maya Sample")
        let charges = [
            charge("s1", "Uber", "rideshare", 34.50, "paid", 12, "Ride to a client dinner on your calendar.", ["Calendar: dinner at 7 PM", "Ride ends near the venue"]),
            charge("s2", "CVS Pharmacy", "pharmacy", 18.20, "unsure", 47, "Could be office supplies or a personal purchase.", ["Mixed-purchase store", "During work hours"]),
            charge("s3", "Balthazar", "restaurant", 212.40, "needs_approval", 130, "Client dinner above the $100 auto-pay limit.", ["Calendar: client dinner", "Above auto-pay limit"]),
            charge("s4", "Netflix", "streaming", 15.49, "personal", 1500, "Personal subscription.", ["Recurring personal charge"]),
            charge("s5", "Staples", "office_supplies", 42.10, "paid", 1620, "Office supplies bought on a workday.", ["Known office vendor"]),
            charge("s6", "Blue Bottle", "coffee", 11.75, "paid", 3100, "Coffee before an on-site meeting.", ["Near the client office"]),
        ]
        return Me(employees: [maya],
                  detail: Detail(employee: maya, paidToday: 34.50, paidTotal: 842.10, pending: [charges[1]], charges: charges),
                  waitingReceipts: [WaitingReceipt(transactionId: "s7", merchant: "Sweetgreen", amount: 28.40)])
    }
}
