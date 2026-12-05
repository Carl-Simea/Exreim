import SwiftUI
import Vision
import VisionKit

/// Apple's document camera: finds the receipt edges and flattens the page.
struct DocumentCamera: UIViewControllerRepresentable {
    static var available: Bool { VNDocumentCameraViewController.isSupported }
    let done: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let vc = VNDocumentCameraViewController()
        vc.delegate = context.coordinator
        return vc
    }
    func updateUIViewController(_ vc: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }
        func documentCameraViewController(_ c: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            done(scan.pageCount > 0 ? scan.imageOfPage(at: 0) : nil)
        }
        func documentCameraViewControllerDidCancel(_ c: VNDocumentCameraViewController) { done(nil) }
        func documentCameraViewController(_ c: VNDocumentCameraViewController, didFailWithError error: Error) { done(nil) }
    }
}

extension UIImage {
    /// Redraws upright and no larger than maxSide pixels.
    func scaled(maxSide: CGFloat) -> UIImage {
        let factor = min(1, maxSide / max(size.width, size.height))
        let target = CGSize(width: size.width * factor, height: size.height * factor)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

enum ReceiptReader {
    static func read(_ image: UIImage) async -> ParsedReceipt {
        guard let cg = image.cgImage else { return parse([]) }
        let rows: [String] = await Task.detached {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            try? VNImageRequestHandler(cgImage: cg).perform([request])
            return group(request.results ?? [])
        }.value
        return parse(rows)
    }

    /// Item name and price are separate text boxes: join boxes that sit on the same line.
    nonisolated static func group(_ boxes: [VNRecognizedTextObservation]) -> [String] {
        var rows: [[VNRecognizedTextObservation]] = []
        for box in boxes.sorted(by: { $0.boundingBox.midY > $1.boundingBox.midY }) {
            if let first = rows.last?.first, abs(first.boundingBox.midY - box.boundingBox.midY) < box.boundingBox.height * 0.6 {
                rows[rows.count - 1].append(box)
            } else {
                rows.append([box])
            }
        }
        return rows.map { row in
            row.sorted { $0.boundingBox.minX < $1.boundingBox.minX }
                .compactMap { $0.topCandidates(1).first?.string }
                .joined(separator: " ")
        }
    }

    static func parse(_ rows: [String]) -> ParsedReceipt {
        var out = ParsedReceipt(merchant: "", total: nil, tax: nil, tip: nil, items: [])
        let price = /(-?)\$?\s?(\d{1,5}[.,]\d{2})\s*[A-Z]?$/
        for row in rows {
            let line = row.trimmingCharacters(in: .whitespaces)
            guard let match = line.firstMatch(of: price) else {
                if out.merchant.isEmpty, line.contains(where: \.isLetter) { out.merchant = line }
                continue
            }
            guard let value = Double(match.2.replacingOccurrences(of: ",", with: ".")), match.1.isEmpty, value > 0 else { continue }
            let name = line[..<match.range.lowerBound].trimmingCharacters(in: CharacterSet(charactersIn: " .:$-*"))
            let key = name.lowercased()
            if key.contains("subtotal") || key.contains("sub total") { continue }
            if key.contains("tax") || key.contains("mwst") { out.tax = value; continue }
            if key.contains("tip") || key.contains("gratuity") { out.tip = value; continue }
            if key.contains("total") || key.contains("summe") { out.total = value; continue }
            if ["cash", "change", "visa", "mastercard", "amex", "debit", "credit", "balance", "tender", "payment"].contains(where: key.contains) { continue }
            if name.contains(where: \.isLetter) { out.items.append(ReceiptLine(name: name, quantity: 1, price: value)) }
        }
        return out
    }
}
