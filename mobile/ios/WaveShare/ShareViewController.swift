import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The share sheet entry "wavemesh" (#230): the files the person shared, a list
/// of the devices in their waves, and the transfer. It reads the devices from
/// the status the app last saved in the shared container -- the extension has
/// no tunnel of its own and nothing to ask.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let model = ShareModel(context: extensionContext)
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

@MainActor
final class ShareModel: ObservableObject {
    enum Phase: Equatable {
        case loading
        case choosing
        case sending(String, Double)
        case finished(String, Bool)
    }

    @Published var phase: Phase = .loading
    @Published var waves: [ShareWave] = []
    /// The label of the wave chosen in the drop-down; none yet means the first.
    @Published var chosenWave: String?
    private var files: [(url: URL, name: String)] = []
    private let context: NSExtensionContext?
    private var task: Task<Void, Never>?

    init(context: NSExtensionContext?) {
        self.context = context
        task = Task { await prepare() }
    }

    private func prepare() async {
        if let data = UserDefaults(suiteName: WaveIdentifiers.appGroup)?.data(forKey: WaveIdentifiers.lastStatusKey),
           let status = try? JSONDecoder().decode(Status.self, from: data)
        {
            waves = ShareTargets.byWave(ShareTargets.from(status))
        }
        let providers = (context?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        for provider in providers {
            if let file = try? await Self.copyToTemporary(provider) { files.append(file) }
        }
        phase = .choosing
        if files.isEmpty { phase = .finished(ShareWords.failure(.unreadable, name: "", to: ""), false) }
    }

    /// The system hands a file over for the length of one callback; sending
    /// takes longer, so it is copied to a folder of the extension's own.
    private static func copyToTemporary(_ provider: NSItemProvider) async throws -> (url: URL, name: String) {
        let type = provider.registeredTypeIdentifiers.first(where: {
            UTType($0)?.conforms(to: .data) == true || UTType($0)?.conforms(to: .item) == true
        }) ?? UTType.data.identifier
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                guard let url else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                    return
                }
                do {
                    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    let name = provider.suggestedName.map { name in
                        url.pathExtension.isEmpty || name.hasSuffix(".\(url.pathExtension)") ? name : "\(name).\(url.pathExtension)"
                    } ?? url.lastPathComponent
                    let copy = folder.appendingPathComponent(name.isEmpty ? url.lastPathComponent : name)
                    try FileManager.default.copyItem(at: url, to: copy)
                    continuation.resume(returning: (copy, copy.lastPathComponent))
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    func send(to target: ShareTarget) {
        guard case .choosing = phase else { return }
        task = Task {
            var failures: [String] = []
            for (index, file) in files.enumerated() {
                phase = .sending(ShareWords.sending(file.name, target.hostname), 0)
                let result = await FiledropSender.send(file: file.url, name: file.name, to: target) { sent, total in
                    Task { @MainActor in
                        let part = total > 0 ? Double(sent) / Double(total) : 1
                        self.phase = .sending(ShareWords.sending(file.name, target.hostname), (Double(index) + part) / Double(self.files.count))
                    }
                }
                switch result {
                case .sent: break
                case .failed(let failure): failures.append(ShareWords.failure(failure, name: file.name, to: target.hostname))
                }
            }
            phase = failures.isEmpty
                ? .finished(files.count == 1 ? ShareWords.sent(files[0].name, target.hostname) : ShareWords.sent("\(files.count)", target.hostname), true)
                : .finished(failures.joined(separator: "\n"), false)
        }
    }

    func cancel() {
        task?.cancel()
        close(error: CocoaError(.userCancelled))
    }

    func close(error: Error? = nil) {
        for file in files { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
        if let error { context?.cancelRequest(withError: error) } else { context?.completeRequest(returningItems: nil) }
    }
}
