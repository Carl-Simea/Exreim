import SwiftUI

@main
struct ReimburseApp: App {
    @StateObject private var store = Store()
    var body: some Scene {
        WindowGroup {
            HomeView().environmentObject(store).preferredColorScheme(.dark)
        }
    }
}
