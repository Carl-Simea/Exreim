import Foundation
import Security

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// The access token is a secret: Keychain, not preferences.
enum Keychain {
    private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "reimburse", kSecAttrAccount: "token"]
    static var token: String {
        get {
            var q = query
            q[kSecReturnData] = true
            var out: CFTypeRef?
            SecItemCopyMatching(q as CFDictionary, &out)
            return (out as? Data).map { String(decoding: $0, as: UTF8.self) } ?? ""
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard !newValue.isEmpty else { return }
            var q = query
            q[kSecValueData] = Data(newValue.utf8)
            SecItemAdd(q as CFDictionary, nil)
        }
    }
}

@MainActor
final class Store: ObservableObject {
    static let defaultServer = "https://exreim.vercel.app"
    private static let defaults = UserDefaults.standard

    @Published var me: Me?
    @Published var error: String?
    @Published var server = defaults.string(forKey: "server") ?? Store.defaultServer {
        didSet { Store.defaults.set(server, forKey: "server") }
    }
    @Published var token = Keychain.token {
        didSet { Keychain.token = token }
    }
    @Published var employeeId = defaults.string(forKey: "employee") ?? "emp_maya" {
        didSet { Store.defaults.set(employeeId, forKey: "employee") }
    }
    @Published var sample = defaults.bool(forKey: "sample") {
        didSet {
            Store.defaults.set(sample, forKey: "sample")
            me = sample ? Sample.me() : nil
            error = nil
        }
    }

    init() {
        if sample { me = Sample.me() }
    }

    /// Changes whenever a different data source is chosen, so polling restarts.
    var source: String { "\(sample)|\(server)|\(token)|\(employeeId)" }

    private func request(_ path: String, body: Data? = nil) async throws -> Data {
        var base = server.trimmingCharacters(in: .whitespacesAndNewlines)
        while base.hasSuffix("/") { base.removeLast() }
        guard let url = URL(string: base + path), url.host() != nil else { throw APIError(message: "The server address is not valid.") }
        var r = URLRequest(url: url, timeoutInterval: body == nil ? 10 : path.hasSuffix("scan") ? 20 : 45)
        if let body {
            r.httpMethod = "POST"
            r.httpBody = body
            r.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        if !token.isEmpty { r.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await URLSession.shared.data(for: r)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let text = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            let fallback = switch code {
            case 401: "The access token is missing or wrong."
            case 404: "This server does not have the app interface yet."
            default: "The server answered with error \(code)."
            }
            throw APIError(message: text ?? fallback)
        }
        return data
    }

    func refresh() async {
        guard !sample else { return }
        let asked = source
        do {
            let id = employeeId.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
            let fresh = try JSONDecoder().decode(Me.self, from: await request("/api/mobile/me?emp=\(id)"))
            guard asked == source else { return }
            me = fresh
            error = nil
        } catch {
            guard asked == source, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }

    func answer(_ charge: Charge, work: Bool) async {
        if sample {
            try? await Task.sleep(for: .milliseconds(400))
            me?.detail.pending.removeAll { $0.id == charge.id }
            if let i = me?.detail.charges.firstIndex(where: { $0.id == charge.id }) {
                me?.detail.charges[i].status = work ? "work" : "personal"
                me?.detail.charges[i].reason = work ? "You marked this as work." : "You marked this as personal."
            }
            return
        }
        do {
            let body = try JSONSerialization.data(withJSONObject: ["transactionId": charge.id, "answer": work ? "work" : "personal"])
            _ = try await request("/api/mobile/answer", body: body)
            await refresh()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func scan(jpeg: Data) async throws -> ScanResponse {
        if sample { throw APIError(message: "Sample mode reads on the iPhone.") }
        let body = try JSONSerialization.data(withJSONObject: ["employeeId": employeeId, "image": jpeg.base64EncodedString()])
        return try JSONDecoder().decode(ScanResponse.self, from: await request("/api/mobile/scan", body: body))
    }

    func submit(_ expense: ExpenseRequest) async throws -> ExpenseResponse {
        if sample {
            try await Task.sleep(for: .milliseconds(700))
            let total = expense.items.reduce(0) { $0 + $1.price } + expense.tax + expense.tip
            me?.waitingReceipts.removeAll { $0.transactionId == expense.transactionId }
            me?.detail.charges.insert(Charge(id: expense.requestId, merchant: expense.merchant, category: expense.category, amount: total,
                                             status: "needs_approval", reason: "Sample receipt. Nothing was sent.",
                                             timestamp: ISO8601DateFormatter().string(from: .now)), at: 0)
            return ExpenseResponse(status: "needs_approval", total: total, approved: total, message: "Sample mode: nothing was sent.")
        }
        let data = try await request("/api/mobile/expense", body: JSONEncoder().encode(expense))
        let result = try JSONDecoder().decode(ExpenseResponse.self, from: data)
        await refresh()
        return result
    }
}
