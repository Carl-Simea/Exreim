import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var server = ""
    @State private var token = ""

    var body: some View {
        NavigationStack {
            Form {
                if let employees = store.me?.employees, !store.sample {
                    Section {
                        Picker("I am", selection: $store.employeeId) {
                            ForEach(employees) { Text($0.name).tag($0.id) }
                        }
                    }
                }
                Section {
                    TextField("https://…", text: $server)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Access token", text: $token)
                } header: {
                    Text("Server")
                } footer: {
                    if store.sample { Text("Sample data is on, so the server is not used.") }
                    else if let error = store.error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                    else if store.me != nil { Label("Connected", systemImage: "checkmark.circle.fill").foregroundStyle(.green) }
                }
                Section {
                    Toggle("Sample data", isOn: $store.sample)
                } footer: {
                    Text("Invented charges to try the app. Nothing leaves your iPhone.")
                }
                Section {
                    Button("Use default server") { server = Store.defaultServer }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if server != store.server || token != store.token {
                            store.server = server
                            store.token = token
                            if !store.sample { store.me = nil; store.error = nil }
                        }
                        dismiss()
                    }
                }
            }
            .onAppear { server = store.server; token = store.token }
        }
    }
}
