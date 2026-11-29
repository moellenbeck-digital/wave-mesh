import AuthenticationServices
import SwiftUI

/// One card per wave, each with its own switch -- the same shape as the tray on
/// the desktop, and for the same reason: a device can be in several waves, and
/// a single "connect" button would not say which one it meant.
struct WaveView: View {
    @StateObject var model: WaveModel
    @Environment(\.webAuthenticationSession) private var webAuthentication
    /// The approval page currently open, cancelled once the login is over.
    @State private var approvalTask: Task<Void, Never>?
    @State private var controlURL = ""
    @SceneStorage("wave.destination") private var destination = "services"
    @SceneStorage("wave.selection") private var selectedWaveID = ""
    @State private var query = ""
    @State private var detailID = ""
    @State private var serviceDetail: ServiceStatus?
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Released after "Log in", so the keyboard does not cover the progress
    /// and the wave that follow.
    @FocusState private var addressFocused: Bool
    /// The wave whose "leave" is being confirmed.
    @State private var leaving: WaveStatus?
    /// The wave whose "Check connection" page is open.
    @State private var checkingWave: WaveStatus?
    /// Versioned, so a changed disclosure is shown again rather than counted as
    /// already accepted.
    @AppStorage("disclosureAccepted.v1") private var disclosureAccepted = false

    /// A server named by a QR code's link, waiting for the person to say yes.
    /// Kept across the disclosure: the first launch after installing is the
    /// very moment somebody scans the code.
    @State private var invite: String?

    var body: some View {
        Group {
            if disclosureAccepted {
                waves
            } else {
                DisclosureView { disclosureAccepted = true }
            }
        }
        .onOpenURL { url in
            if let server = WaveInvite.server(from: url) { invite = server }
        }
    }

    /// The wave this phone is already in at the invited server, if any.
    private var invitedWave: WaveStatus? {
        guard let invite else { return nil }
        return model.status.waves.first { $0.controlUrl == invite }
    }

    private var inviteHost: String {
        invite.flatMap { URL(string: $0)?.host() } ?? ""
    }

    private var selectedWave: WaveStatus? {
        model.status.waves.first { $0.id == selectedWaveID } ?? model.status.waves.first
    }

    private var waves: some View {
        adaptiveNavigation
            .onChange(of: destination) { _, _ in detailID = ""; query = "" }
            .onChange(of: selectedWave?.id) { _, _ in detailID = ""; serviceDetail = nil; query = "" }
            .onChange(of: model.approval) { _, approval in
                approvalTask?.cancel()
                approvalTask = nil
                guard let approval else { return }
                #if DEBUG
                    // The UI tests' stand-in link: the system sheet would
                    // stop them, and there is nothing behind it to approve.
                    if approval.url.host == "approval.invalid" { return }
                #endif
                // The system's sign-in sheet rather than a Safari view of our
                // own: it shares Safari's cookies, so somebody signed in to
                // the control server there is not asked again -- with a
                // password and a second factor -- every time. Nothing calls
                // back; the core notices the approval, and the sheet is
                // cancelled when the login is over.
                approvalTask = Task {
                    _ = try? await webAuthentication.authenticate(
                        using: approval.url,
                        callbackURLScheme: "wavemesh-approval",
                        preferredBrowserSession: .shared
                    )
                    if !Task.isCancelled { model.approval = nil }
                }
            }
            .confirmationDialog(
                "Another VPN is connected",
                isPresented: Binding(get: { model.takeover != nil }, set: { if !$0 { model.takeover = nil } }),
                titleVisibility: .visible,
                presenting: model.takeover
            ) { takeover in
                Button("Connect wavemesh") { takeover.proceed() }
                    .accessibilityIdentifier("takeover.confirm")
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("iOS runs one VPN at a time. Connecting wavemesh disconnects the other one, for example Tailscale.")
            }
            .confirmationDialog(
                Text("Leave \(leaving?.label ?? "")?"),
                isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
                titleVisibility: .visible,
                presenting: leaving
            ) { wave in
                Button("Leave this wave", role: .destructive) { model.logout(controlURL: wave.id) }
                    .accessibilityIdentifier("leave.confirm")
            } message: { _ in
                Text("This device leaves the wave and forgets its keys. Joining again needs a new approval.")
            }
            .sheet(item: $checkingWave) { wave in
                CheckView(wave: wave, tunnelUp: model.tunnelUp, probe: checkProbe)
            }
            .sheet(item: $serviceDetail) { service in
                NavigationStack {
                    ServiceDetail(service: service, wave: selectedWave?.label ?? "")
                        .toolbar { Button("Done") { serviceDetail = nil }.accessibilityIdentifier("service.detail.close") }
                }
            }
            // From a QR code: fill in nothing silently, join nothing silently.
            .confirmationDialog(
                Text("Connect to \(inviteHost)?"),
                isPresented: Binding(get: { invite != nil }, set: { if !$0 { invite = nil } }),
                titleVisibility: .visible
            ) {
                if invitedWave != nil {
                    Button("Add another wave at this server", action: acceptInvite)
                        .accessibilityIdentifier("invite.confirm")
                } else {
                    Button("Connect", action: acceptInvite)
                        .accessibilityIdentifier("invite.confirm")
                }
                Button("Cancel", role: .cancel) { invite = nil }
                    .accessibilityIdentifier("invite.cancel")
            } message: {
                if invitedWave != nil {
                    Text("This phone is already in a wave at \(inviteHost). It can join another one there; you approve it in the browser.")
                } else {
                    Text("This phone joins a wave at \(inviteHost) once you approve it in the browser.")
                }
            }
        .task { await model.load() }
    }

    /// Says where a login is: a join that shows nothing for half a minute
    /// looks exactly like one that was ignored.
    private let destinations = ["services", "devices", "diagnostics", "settings"]
    private func title(_ page: String) -> LocalizedStringKey {
        switch page {
        case "services": return "Services"
        case "devices": return "Devices"
        case "diagnostics": return "Diagnostics"
        default: return "Settings"
        }
    }
    private func symbol(_ page: String) -> String {
        switch page {
        case "services": return "square.grid.2x2"
        case "devices": return "desktopcomputer"
        case "diagnostics": return "stethoscope"
        default: return "gearshape"
        }
    }

    private var sidebar: some View {
        List(destinations, id: \.self) { target in
            Button { destination = target } label: { Label(title(target), systemImage: symbol(target)) }
                .foregroundStyle(destination == target ? Color("ProductOnSelection") : Color("ProductText"))
                .accessibilityIdentifier("tab.\(target)")
                .listRowBackground(RoundedRectangle(cornerRadius: 8).fill(destination == target ? Color("ProductSelection") : Color.clear))
        }
        .scrollContentBackground(.hidden)
        .background(Color("ProductSidebar"))
        .navigationTitle(Text(verbatim: "wavemesh"))
        .toolbar { ToolbarItem(placement: .principal) { ProductWordmark() } }
        .navigationSplitViewColumnWidth(min: 180, ideal: 220, max: 250)
    }

    @ViewBuilder private var adaptiveNavigation: some View {
        if sizeClass == .regular {
            if destination == "services" || destination == "devices" {
                NavigationSplitView {
                    sidebar
                } content: {
                    NavigationStack { page(destination) }
                        .navigationSplitViewColumnWidth(min: 320, ideal: 400, max: 480)
                } detail: {
                    NavigationStack {
                        if let wave = selectedWave, let service = wave.services.first(where: { "service:\($0.id)" == detailID }) {
                            ServiceDetail(service: service, wave: wave.label)
                        } else if let wave = selectedWave, let peer = wave.peers.first(where: { "device:\($0.id)" == detailID }) {
                            PeerDetail(peer: peer, wave: wave.label, live: model.tunnelUp && wave.enabled && wave.connected)
                        } else {
                            ContentUnavailableView("Select a device or service.", systemImage: "sidebar.left")
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .background(Color("ProductBackground"))
                        }
                    }
                }
            } else {
                NavigationSplitView { sidebar } detail: {
                    NavigationStack { page(destination) }
                }
            }
        } else {
            TabView(selection: $destination) {
                ForEach(destinations, id: \.self) { target in
                    NavigationStack { page(target) }
                        .tabItem { Label(title(target), systemImage: symbol(target)) }
                        .tag(target)
                        .accessibilityIdentifier("tab.\(target)")
                }
            }
        }
    }

    private func serviceDetailsButton(_ service: ServiceStatus, expanded: Bool) -> some View {
        Button {
            if sizeClass == .regular { detailID = "service:\(service.id)" }
            else { serviceDetail = service }
        } label: {
            if expanded {
                Label("Service details", systemImage: "info.circle").frame(minHeight: 44)
            } else {
                Image(systemName: "info.circle").frame(minWidth: 44, minHeight: 44).accessibilityLabel("Service details")
            }
        }
        .buttonStyle(.borderless)
        .accessibilityIdentifier("service.details.\(service.name)")
    }

    private func page(_ page: String) -> some View {
        pageList(page)
            .navigationTitle(title(page))
            .scrollDismissesKeyboard(.immediately)
            .toolbar {
                Button(model.tunnelUp ? LocalizedStringKey("Disconnect") : LocalizedStringKey("Connect")) {
                    model.tunnelUp ? model.disconnect() : model.connect()
                }.accessibilityIdentifier(model.tunnelUp ? "tunnel.disconnect" : "tunnel.connect")
            }
    }

    @ViewBuilder private func pageList(_ page: String) -> some View {
        if page == "services" || page == "devices" {
            content(page).searchable(text: $query, prompt: "Search devices and services")
        } else {
            content(page)
        }
    }

    private func content(_ page: String) -> some View {
        List {
            Group {
                if page == "settings" {
                    ProductWordmark().listRowBackground(Color.clear)
                }
                if let failure = model.failure {
                    Section {
                        Label(failure, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(Color("ProductDanger"))
                            .accessibilityIdentifier("failure")
                        Button("Dismiss") { model.failure = nil }
                    }
                }

                if !model.tunnelUp && !model.status.waves.isEmpty && model.login == .idle {
                    Section {
                        // The cards below are what the tunnel last reported;
                        // saying so keeps them from reading as live.
                        Label("The tunnel is off. Nothing in your waves is reachable from this device.", systemImage: "pause.circle")
                            .accessibilityIdentifier("tunnelOff")
                        Button("Connect") { model.connect() }
                    }
                }

                loginProgress


            if page != "settings" {
                Section {
                    Picker("Wave", selection: Binding(get: { selectedWave?.id ?? "" }, set: { selectedWaveID = $0 })) {
                        ForEach(model.status.waves) { wave in Text(verbatim: wave.label).tag(wave.id) }
                    }.accessibilityIdentifier("wave.select")
                    Button("Add another wave") { destination = "settings" }
                }
            }
            if page == "settings" {
                ForEach(model.status.waves) { wave in waveControls(wave, directory: false) }
                Section {
                    TextField("Control server, e.g. wave.example.com", text: $controlURL)
                        .focused($addressFocused)
                        .accessibilityIdentifier("join.address")
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.join)
                        .onSubmit(join)
                    Button("Log in", action: join)
                        .accessibilityIdentifier("join.login")
                        .disabled(controlURL.trimmingCharacters(in: .whitespaces).isEmpty || model.login != .idle)
                } header: {
                    Text(model.status.waves.isEmpty ? "Join a wave" : "Add another wave")
                } footer: {
                    if model.status.waves.isEmpty {
                        // Not in any wave is a different thing from a tunnel
                        // that is down, and saying so is the difference
                        // between a person looking for a bug and a person
                        // logging in.
                        Text("This device is in no wave yet. Enter the address of your control server to join one; the tunnel starts by itself.")
                    }
                }

                Section {
                    TextField("Device name", text: $model.deviceName)
                        .accessibilityIdentifier("device.name")
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                } header: {
                    Text("This device")
                } footer: {
                    let label = DeviceName.label(model.deviceName)
                    Text("In the next wave you join, this device is called \(label.isEmpty ? "node" : label). A wave it is already in keeps the name it got there.")
                        .accessibilityIdentifier("device.preview")
                }

                Section {
                    Toggle("Connect automatically", isOn: $model.autoConnect)
                        .accessibilityIdentifier("autoConnect")
                        .tint(Color.accentColor)
                } footer: {
                    Text("After a restart or a network change the tunnel comes back by itself. iOS runs one VPN at a time: switch this off if you also use another one and want to choose each time.")
                }

                Section {
                    NavigationLink("Log") { LogPage() }
                        .accessibilityIdentifier("log")
                }
            } else if let wave = selectedWave {
                if page == "services" {
                    Section {
                        let services = wave.services.filter { query.isEmpty || "\($0.name) \($0.dnsName) \($0.url)".localizedCaseInsensitiveContains(query) }
                        if services.isEmpty { Text(query.isEmpty ? "No services in this wave yet." : "No matching services.").foregroundStyle(Color("ProductMuted")) }
                        ForEach(services) { service in
                            if typeSize.isAccessibilitySize {
                                VStack(alignment: .leading, spacing: 12) {
                                    ServiceRow(service: service).buttonStyle(.borderless)
                                    serviceDetailsButton(service, expanded: true)
                                }
                            } else {
                                HStack {
                                    ServiceRow(service: service).buttonStyle(.borderless)
                                    serviceDetailsButton(service, expanded: false)
                                }
                            }
                        }
                    } footer: { Text("A device connection does not verify the application or its sign-in.") }
                    if !wave.enabled { Text("This wave is paused.").foregroundStyle(Color("ProductMuted")) }
                } else if page == "devices" {
                    Section("This device") {
                        CopyableRow(title: wave.dnsName.isEmpty ? wave.hostname : wave.dnsName, detail: wave.ipv4)
                    }
                    Section("Devices") {
                        let peers = wave.peers.filter { query.isEmpty || "\($0.hostname) \($0.dnsName) \($0.ipv4)".localizedCaseInsensitiveContains(query) }
                        if peers.isEmpty { Text("No matching devices.").foregroundStyle(Color("ProductMuted")) }
                        ForEach(peers) { peer in
                            if sizeClass == .regular {
                                Button { detailID = "device:\(peer.id)" } label: {
                                    PeerRow(peer: peer, live: model.tunnelUp && wave.enabled && wave.connected)
                                }
                            } else {
                                NavigationLink { LivePeerDetail(waveID: wave.id, peerID: peer.id, model: model) } label: {
                                    PeerRow(peer: peer, live: model.tunnelUp && wave.enabled && wave.connected)
                                }
                            }
                        }
                    }
                } else {
                    waveControls(wave, directory: false, management: false)
                    Section { NavigationLink("Log") { LogPage() }.accessibilityIdentifier("log") }
                    Section { Text("The connection overview uses the latest tunnel status. Check connection runs a separate TCP test; it does not check website sign-in.") }
                }
            } else {
                Section { Text("This device is in no wave yet. Enter the address of your control server to join one; the tunnel starts by itself.") }
            }
            }.listRowBackground(Color("ProductSurface"))
        }.scrollContentBackground(.hidden).background(Color("ProductBackground"))
    }

    private func waveControls(_ wave: WaveStatus, directory: Bool, management: Bool = true) -> some View {
        WaveSection(wave: wave, live: model.tunnelUp,
            onToggle: { model.setEnabled(wave, $0) }, onLeave: { leaving = wave },
            onLoginAgain: { model.loginAgain(wave) }, onAddWave: { model.addWave(at: wave) },
            onCheck: { checkingWave = wave }, showDirectory: directory, showManagement: management)
    }

    @ViewBuilder
    private var loginProgress: some View {
        switch model.login {
        case .idle:
            EmptyView()
        case .connecting(let address):
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Connecting to \(address)…")
                }
                .accessibilityIdentifier("login.connecting")
                // Cancellable here too: the core keeps trying a control server
                // that is not there yet for as long as it takes.
                Button("Cancel", role: .destructive) { model.cancelLogin() }
                    .accessibilityIdentifier("login.cancel")
            }
        case .waitingForApproval(let address):
            // An address, or a wave's key ("https://…#a1b2") when one is
            // logged in again: the host is what a person recognises.
            Section(URL(string: address)?.host() ?? address) {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Waiting for approval in the browser…")
                }
                .accessibilityIdentifier("login.waiting")
                Button("Open the approval page again") { model.reopenApproval() }
                Button("Cancel", role: .destructive) { model.cancelLogin() }
                    .accessibilityIdentifier("login.cancel")
            }
        }
    }

    private func acceptInvite() {
        guard let server = invite else { return }
        invite = nil
        if let wave = model.status.waves.first(where: { $0.controlUrl == server }) {
            model.addWave(at: wave)
        } else {
            controlURL = server
            join()
        }
    }

    private func join() {
        addressFocused = false
        let address = controlURL
        Task {
            if await model.join(controlURL: address) { controlURL = "" }
        }
    }
}

/// One wave: its switch, this device's name in it, and who else is there.
private struct WaveSection: View {
    let wave: WaveStatus
    /// Whether this is the tunnel's current word or the last one it said.
    let live: Bool
    let onToggle: (Bool) -> Void
    let onLeave: () -> Void
    let onLoginAgain: () -> Void
    let onAddWave: () -> Void
    let onCheck: () -> Void
    var showDirectory = true
    var showManagement = true

    var body: some View {
        Section {
            Toggle(isOn: Binding(get: { wave.enabled }, set: onToggle)) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: wave.label).font(.headline)
                    // Several waves can share a server; the name above is the
                    // wave's own, this says where it lives.
                    if let host = URL(string: wave.controlUrl)?.host(), host != wave.label {
                        Text(verbatim: host).font(.caption).foregroundStyle(Color("ProductMuted"))
                    }
                }
            }
            // Petrol, not the system's green: there is no success green
            // (DESIGN.md), and "on" is the one signal.
            .tint(Color.accentColor)
            .accessibilityIdentifier("wave.toggle.\(wave.label)")
            .disabled(!live || wave.problem == "removed")

            problem

            if wave.enabled && live {
                if !wave.dnsName.isEmpty {
                    CopyableRow(title: wave.dnsName, detail: wave.ipv4)
                        .accessibilityIdentifier("wave.self.\(wave.label)")
                }
                if !wave.connected {
                    // The tunnel keeps carrying traffic without the control
                    // connection -- the netmap is signed and already here --
                    // so this is a warning, not an outage.
                    Text("no control connection; peers will stop being updated")
                        .font(.footnote)
                        .foregroundStyle(Color("ProductWarning"))
                }
                if showDirectory {
                ForEach(wave.peers) { peer in
                    PeerRow(peer: peer)
                }
                ForEach(wave.services) { service in
                    ServiceRow(service: service)
                }
                }
                relayRow
            } else if !wave.enabled && wave.problem.isEmpty {
                Text("Paused. This device stays in the wave and can switch it back on without a new approval.")
                    .accessibilityIdentifier("wave.paused.\(wave.label)")
                    .font(.footnote)
                    .foregroundStyle(Color("ProductMuted"))
            }

            if wave.enabled && live && wave.problem.isEmpty {
                Button("Check connection", systemImage: "stethoscope", action: onCheck)
                    .accessibilityIdentifier("wave.check.\(wave.label)")
            }

            // The tray's "Open <host>": devices, people, access rules and
            // renaming this device all live in the web interface.
            if showManagement {
            if let url = URL(string: wave.controlUrl) {
                Link(destination: url) {
                    Label("Open the web interface", systemImage: "safari")
                }
                .accessibilityIdentifier("wave.web.\(wave.label)")
            }

            // Another project's network on the same server: a new enrolment,
            // and the approval asks which wave.
            Button("Add another wave at this server", systemImage: "plus.circle", action: onAddWave)
                .disabled(!live)
                .accessibilityIdentifier("wave.add.\(wave.label)")

            Button("Leave this wave", role: .destructive, action: onLeave)
                .disabled(!live)
                .accessibilityIdentifier("wave.leave.\(wave.label)")
            }
        }
    }

    /// Whether this wave has the relay that reaches what no direct path can:
    /// a connector behind a cluster's NAT, a phone behind its carrier's. A peer
    /// with "no fixed path" and no handshake is otherwise a mystery; with this
    /// line it has an explanation.
    @ViewBuilder
    private var relayRow: some View {
        if !wave.relay.isEmpty {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Relay connected")
                    Text(verbatim: URL(string: wave.relay)?.host() ?? wave.relay)
                        .font(.caption).foregroundStyle(Color("ProductMuted"))
                }
            } icon: {
                Image(systemName: "point.3.connected.trianglepath.dotted")
            }
            .font(.footnote)
            .accessibilityIdentifier("wave.relay.\(wave.label)")
        } else if wave.relayOffered == true {
            warning("Relay not connected: devices only reachable through it are cut off until it is back.")
                .accessibilityIdentifier("wave.relayDown.\(wave.label)")
        } else if wave.relayOffered == false {
            warning("This server offers no relay. Devices the phone cannot reach directly, such as a connector in a cluster, stay unreachable.")
                .accessibilityIdentifier("wave.noRelay.\(wave.label)")
        }
    }

    /// A warning said whole: cut short in a list row, the part that explains
    /// it was lost.
    /// Not a Label: in a list row its title stops at three lines.
    private func warning(_ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: "exclamationmark.triangle")
            Text(text)
                .lineLimit(nil)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.footnote)
        .foregroundStyle(Color("ProductWarning"))
        .accessibilityElement(children: .combine)
    }

    /// What is wrong with this wave, said where the wave is.
    @ViewBuilder
    private var problem: some View {
        switch wave.problem {
        case "removed":
            Label("This device was removed from the wave. Log in again to come back; it needs a new approval.", systemImage: "person.crop.circle.badge.xmark")
                .foregroundStyle(Color("ProductDanger"))
                .accessibilityIdentifier("wave.removed.\(wave.label)")
            Button("Log in again", action: onLoginAgain)
                .accessibilityIdentifier("wave.loginAgain.\(wave.label)")
        case "netmap-rejected":
            Label("The control server sent a network map that does not carry its signature. Nothing in it was used; the wave keeps the last good one.", systemImage: "exclamationmark.shield")
                .foregroundStyle(Color("ProductDanger"))
        case "failed":
            Label("This wave did not come up: \(wave.detail)", systemImage: "exclamationmark.triangle")
                .foregroundStyle(Color("ProductDanger"))
        default:
            EmptyView()
        }
    }
}

/// A service: tapped, it opens -- in the browser, like the tray and the web
/// do; held, its name and address can be copied.
private struct ServiceRow: View {
    let service: ServiceStatus

    var body: some View {
        let title = service.dnsName.isEmpty ? service.name : service.dnsName
        Group {
            if let url = URL(string: service.url), ["https", "http"].contains(url.scheme?.lowercased() ?? "") {
                Link(destination: url) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: title)
                                .multilineTextAlignment(.leading)
                                .accessibilityIdentifier("service.\(service.name)")
                            Text(verbatim: service.ipv4).font(.caption).foregroundStyle(Color("ProductMuted"))
                        }
                        Spacer()
                        Image(systemName: "arrow.up.forward.square").font(.system(size: 20)).foregroundStyle(.tint)
                    }
                }
            } else {
                CopyableRow(title: title, detail: service.ipv4)
            }
        }
        .contextMenu {
            Button("Copy name", systemImage: "doc.on.doc") { UIPasteboard.general.string = title }
            Button("Copy address", systemImage: "number") { UIPasteboard.general.string = service.ipv4 }
        }
    }
}

/// A name and an address, both copyable: the name is what gets typed into a
/// browser or an SSH client, so it has to be easy to take from here.
private struct CopyableRow: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: title).textSelection(.enabled)
            Text(verbatim: detail).font(.caption).foregroundStyle(Color("ProductMuted")).textSelection(.enabled)
        }
        .contextMenu {
            Button("Copy name", systemImage: "doc.on.doc") { UIPasteboard.general.string = title }
            if !detail.isEmpty {
                Button("Copy address", systemImage: "number") { UIPasteboard.general.string = detail }
            }
        }
    }
}

private struct PeerRow: View {
    let peer: PeerStatus
    var live = true

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            // State never by colour alone: the dot is decoration, the word
            // beside it says it.
            Circle()
                .fill(peer.online && live ? Color("ProductSuccess") : Color.secondary.opacity(0.5))
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                // One line, shortened in the middle: the end of a name is the
                // wave's domain, the start is what tells two devices apart.
                Text(verbatim: peer.dnsName.isEmpty ? peer.hostname : peer.dnsName)
                    .lineLimit(1)
                    .truncationMode(.middle)
                // Address and path below the name rather than beside it:
                // side by side they squeezed the name into broken lines.
                Text(verbatim: "\(peer.ipv4) · \(!live ? String(localized: "Status unavailable") : peer.online ? path : String(localized: "offline"))")
                    .font(.caption)
                    .foregroundStyle(Color("ProductMuted"))
                if live && peer.lastHandshakeSeconds >= 0 {
                    // Our own view, beside the server's online state: when the
                    // two last talked through the tunnel.
                    Text("Last handshake \(Self.ago(peer.lastHandshakeSeconds))")
                        .font(.caption2)
                        .foregroundStyle(Color("ProductMuted"))
                } else if live && peer.online && peer.via != "idle" {
                    // Online at the server, yet never reached from here: the
                    // case a missing relay produces, and otherwise just a row
                    // that looks fine and never answers. Not for an idle peer:
                    // the core leaves those alone on purpose (battery), so no
                    // handshake is what idle looks like, not a fault.
                    Text("Not reached yet")
                        .font(.caption2)
                        .foregroundStyle(Color("ProductWarning"))
                }
            }
        }
        .contextMenu {
            Button("Copy name", systemImage: "doc.on.doc") { UIPasteboard.general.string = peer.dnsName }
            Button("Copy address", systemImage: "number") { UIPasteboard.general.string = peer.ipv4 }
        }
    }

    /// One for all rows: every row is drawn again each second.
    private static let agoFormatter: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter
    }()

    private static func ago(_ seconds: Int) -> String {
        agoFormatter.localizedString(fromTimeInterval: -TimeInterval(seconds))
    }

    /// No confirmed path is not the same as a tunnel that is down: without one
    /// every packet is sprayed at all known candidates, which carries -- it is
    /// only wasteful and unmeasured. Saying "connecting" here would claim the
    /// tunnel is down while a ping over it answers in 16 ms.
    ///
    /// A plain `String`, so every piece goes through `String(localized:)`
    /// explicitly -- `Text(path)` would show it verbatim.
    private var path: String {
        if peer.via.isEmpty { return String(localized: "no fixed path") }
        // Nothing sent to it lately, so nothing is measured: the core probes
        // a peer only while something talks to it.
        if peer.via == "idle" { return String(localized: "idle") }
        // The core says "relay" or the address of the direct path; only the
        // word is translated, an address is the same in every language.
        let via = peer.via == "relay" ? String(localized: "relay") : peer.via
        // Catalog key: "%@ · %lld ms" (String becomes %@, Int becomes %lld).
        if peer.rttMs > 0 { return String(localized: "\(via) · \(peer.rttMs) ms") }
        return via
    }
}

/// The real connection test, or -- under the UI tests, which have no
/// tunnel to connect through -- one that answers for every service.
private let checkProbe: (String, UInt16) async -> Probe = {
    #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-UITestFakeTunnel") {
            return { _, _ in .answered(milliseconds: 23) }
        }
    #endif
    return { host, port in await Probe.tcp(host: host, port: port) }
}()


private struct ServiceDetail: View {
    let service: ServiceStatus
    let wave: String
    var body: some View {
        List {
            Group {
            LabeledContent("Wave", value: wave)
            LabeledContent("Service name", value: service.name)
            CopyableRow(title: service.dnsName, detail: service.ipv4)
            Text(verbatim: service.url).textSelection(.enabled)
            if let url = URL(string: service.url), ["https", "http"].contains(url.scheme?.lowercased() ?? "") {
                Link("Open service", destination: url)
                ShareLink(item: url) { Label("Share address", systemImage: "square.and.arrow.up") }
            }
            Text("A device connection does not verify the application or its sign-in.")
            }.listRowBackground(Color("ProductSurface"))
        }.scrollContentBackground(.hidden).background(Color("ProductBackground")).navigationTitle("Service details")
    }
}

private struct PeerDetail: View {
    let peer: PeerStatus
    let wave: String
    let live: Bool
    var body: some View {
        List {
            Group {
            LabeledContent("Wave", value: wave)
            LabeledContent("Device name", value: peer.hostname)
            CopyableRow(title: peer.dnsName, detail: peer.ipv4)
            PeerRow(peer: peer, live: live)
            ShareLink(item: peer.dnsName.isEmpty ? peer.ipv4 : peer.dnsName) {
                Label("Share address", systemImage: "square.and.arrow.up")
            }
            }.listRowBackground(Color("ProductSurface"))
        }.scrollContentBackground(.hidden).background(Color("ProductBackground")).navigationTitle("Device details")
    }
}


private struct LivePeerDetail: View {
    let waveID: String
    let peerID: String
    @ObservedObject var model: WaveModel
    var body: some View {
        if let wave = model.status.waves.first(where: { $0.id == waveID }),
           let peer = wave.peers.first(where: { $0.id == peerID }) {
            PeerDetail(peer: peer, wave: wave.label, live: model.tunnelUp && wave.enabled && wave.connected)
        } else { ContentUnavailableView("Status unavailable", systemImage: "questionmark.circle")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color("ProductBackground")) }
    }
}


/// Transparent Space Grotesk wordmark; the asset selects black/white wave for the current appearance.
private struct ProductWordmark: View {
    @ScaledMetric(relativeTo: .title2) private var width = 160.0
    var body: some View {
        Image("Wordmark")
            .resizable().scaledToFit()
            .frame(width: min(width, 240))
            .accessibilityLabel(Text(verbatim: "wavemesh"))
    }
}
