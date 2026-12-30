import CryptoKit
import Foundation
import Network

// Filedrop (#230), the sending side on the phone. The protocol is the one in
// packages/ipc/src/filedrop/wire.ts, and this file is its second implementation:
//
//   sender   -> {"type":"offer","v":1,"name":"a.pdf","size":123}\n
//   receiver -> {"type":"accept"}\n   or   {"type":"reject","reason":"declined"}\n
//   sender   -> <size bytes> <32 bytes: SHA-256 of them>
//   receiver -> {"type":"done"}\n     or   {"type":"error","reason":"digest"}\n
//
// The phone only sends. The share sheet's process is a different one from the
// tunnel's, and its sockets go through the tunnel like any app's: the packet
// tunnel provider is system-wide.

enum Filedrop {
    /// The TCP port on the target's wave address.
    static let port: UInt16 = 47474
    /// The receiver gives another user's offer 60 s; the sender waits 15 s more,
    /// so the refusal it reports is the receiver's word and not its own guess.
    static let answerTimeout: TimeInterval = 75
    static let connectTimeout: TimeInterval = 10
    static let maxLine = 4096
    static let chunk = 1 << 20

    /// One line, JSON, newline-terminated.
    static func offerLine(name: String, size: Int64) -> Data {
        let object: [String: Any] = ["type": "offer", "v": 1, "name": name, "size": size]
        let json = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data()
        return json + Data("\n".utf8)
    }

    enum Answer: Equatable {
        case accept
        case reject(String)
        case invalid
    }

    static func parseAnswer(_ line: String) -> Answer {
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let type = object["type"] as? String
        else { return .invalid }
        if type == "accept" { return .accept }
        if type == "reject" { return .reject(object["reason"] as? String ?? "declined") }
        return .invalid
    }

    /// Why a file did not arrive, in terms the share sheet can word.
    enum Failure: Equatable {
        /// The person said no.
        case declined
        /// Nobody answered in time: the receiver counts that as no.
        case timeout
        /// The control server says the device is not connected, and nothing answered.
        case offline
        /// Nothing answered: off the wave's network, or its policy does not let this device in.
        case unreachable
        /// The device is there, and no tray is running that could receive.
        case noReceiver
        case unknownPeer
        case busy
        case noSpace
        case unreadable
        case failed(String)
    }

    static func failure(forReject reason: String) -> Failure {
        switch reason {
        case "declined": return .declined
        case "timeout": return .timeout
        case "unknown-peer": return .unknownPeer
        case "busy": return .busy
        case "no-space": return .noSpace
        default: return .failed(reason)
        }
    }

    /// "Connection refused" proves the device is up; any other silence is
    /// offline when the wave said so and unreachable when it did not.
    static func connectFailure(refused: Bool, reportedOnline: Bool) -> Failure {
        if refused { return .noReceiver }
        return reportedOnline ? .unreachable : .offline
    }
}

/// A device the file can go to.
struct ShareTarget: Identifiable, Equatable {
    let waveLabel: String
    let hostname: String
    let dnsName: String
    let address: String
    /// What the control server last said; a warning, not a bar.
    let online: Bool
    var id: String { "\(waveLabel)|\(address)|\(hostname)" }
}

enum ShareTargets {
    /// The peers of the waves that are on: a device the wave's policy hides is
    /// not in a netmap and so not here, which is what "not reachable by the
    /// ACL" means for the list. Online ones first.
    static func from(_ status: Status) -> [ShareTarget] {
        let targets = status.waves
            .filter { $0.enabled && $0.problem.isEmpty }
            .flatMap { wave in
                wave.peers.filter { !$0.ipv4.isEmpty }.map {
                    ShareTarget(waveLabel: wave.label, hostname: $0.hostname, dnsName: $0.dnsName, address: $0.ipv4, online: $0.online)
                }
            }
        return targets.sorted {
            if $0.online != $1.online { return $0.online }
            return $0.hostname.localizedCaseInsensitiveCompare($1.hostname) == .orderedAscending
        }
    }

    /// The waves for the drop-down (#241), as the tray's picker has them: each
    /// wave once, by name, and its devices in the order they came (online
    /// first). A wave with no device is not here; there is nothing to choose in it.
    static func byWave(_ targets: [ShareTarget]) -> [ShareWave] {
        var labels: [String] = []
        var devices: [String: [ShareTarget]] = [:]
        for target in targets {
            if devices[target.waveLabel] == nil { labels.append(target.waveLabel) }
            devices[target.waveLabel, default: []].append(target)
        }
        return labels
            .sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
            .map { ShareWave(label: $0, targets: devices[$0] ?? []) }
    }

    /// The wave called `label`, or the first one when there is none of that
    /// name (or none was chosen yet).
    static func selected(_ waves: [ShareWave], label: String?) -> ShareWave? {
        waves.first { $0.label == label } ?? waves.first
    }
}

/// One wave in the drop-down and the devices the list shows once it is chosen.
struct ShareWave: Identifiable, Equatable {
    let label: String
    let targets: [ShareTarget]
    var id: String { label }
}

enum FiledropResult: Equatable {
    case sent(bytes: Int64)
    case failed(Filedrop.Failure)
}

/// One TCP connection to a device's wave address, with async reads and writes
/// and a deadline on each wait.
final class FiledropConnection {
    private let connection: NWConnection
    private let queue = DispatchQueue(label: "org.wavemesh.filedrop")

    init(host: String, port: UInt16 = Filedrop.port) {
        connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port) ?? 47474, using: .tcp)
    }

    enum ConnectError: Error {
        case refused
        case silent
    }

    func start(timeout: TimeInterval = Filedrop.connectTimeout) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { [connection, queue] in
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                    var finished = false
                    connection.stateUpdateHandler = { state in
                        guard !finished else { return }
                        switch state {
                        case .ready:
                            finished = true
                            continuation.resume()
                        case .failed(let error), .waiting(let error):
                            if case .posix(let code) = error, code == .ECONNREFUSED {
                                finished = true
                                continuation.resume(throwing: ConnectError.refused)
                            } else if case .failed = state {
                                finished = true
                                continuation.resume(throwing: ConnectError.silent)
                            }
                        case .cancelled:
                            finished = true
                            continuation.resume(throwing: ConnectError.silent)
                        default:
                            break
                        }
                    }
                    connection.start(queue: queue)
                }
            }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                throw ConnectError.silent
            }
            defer { group.cancelAll() }
            try await group.next()
        }
    }

    func send(_ data: Data) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            connection.send(content: data, completion: .contentProcessed { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            })
        }
    }

    /// The next line without its newline. Nothing follows a line in this
    /// protocol until the sender speaks again, so reading past the newline
    /// cannot swallow anything that matters.
    func receiveLine(timeout: TimeInterval) async throws -> String {
        try await withThrowingTaskGroup(of: String.self) { group in
            group.addTask { [self] in
                var buffer = Data()
                while buffer.count <= Filedrop.maxLine {
                    let piece: Data = try await withCheckedThrowingContinuation { continuation in
                        connection.receive(minimumIncompleteLength: 1, maximumLength: Filedrop.maxLine) { data, _, isComplete, error in
                            if let error { continuation.resume(throwing: error) }
                            else if let data, !data.isEmpty { continuation.resume(returning: data) }
                            else if isComplete { continuation.resume(throwing: ConnectError.silent) }
                            else { continuation.resume(returning: Data()) }
                        }
                    }
                    buffer.append(piece)
                    if let newline = buffer.firstIndex(of: 0x0a) {
                        return String(decoding: buffer[buffer.startIndex ..< newline], as: UTF8.self)
                    }
                }
                throw ConnectError.silent
            }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                throw ConnectError.silent
            }
            defer { group.cancelAll() }
            guard let line = try await group.next() else { throw ConnectError.silent }
            return line
        }
    }

    func close() {
        connection.cancel()
    }
}

enum FiledropSender {
    /// Sends one file. `reportedOnline` is what the control server last said
    /// about the target; it only chooses the word for a silence.
    static func send(
        file url: URL,
        name: String,
        to target: ShareTarget,
        progress: @escaping (Int64, Int64) -> Void = { _, _ in }
    ) async -> FiledropResult {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = (attributes[.size] as? NSNumber)?.int64Value,
              let handle = try? FileHandle(forReadingFrom: url)
        else { return .failed(.unreadable) }
        defer { try? handle.close() }

        let connection = FiledropConnection(host: target.address)
        defer { connection.close() }
        do {
            try await connection.start()
        } catch FiledropConnection.ConnectError.refused {
            return .failed(Filedrop.connectFailure(refused: true, reportedOnline: target.online))
        } catch {
            return .failed(Filedrop.connectFailure(refused: false, reportedOnline: target.online))
        }

        do {
            try await connection.send(Filedrop.offerLine(name: name, size: size))
            switch Filedrop.parseAnswer(try await connection.receiveLine(timeout: Filedrop.answerTimeout)) {
            case .accept: break
            case .reject(let reason): return .failed(Filedrop.failure(forReject: reason))
            case .invalid: return .failed(.failed("the receiver answered nonsense"))
            }

            var hasher = SHA256()
            var sent: Int64 = 0
            while sent < size {
                let wanted = Int(min(Int64(Filedrop.chunk), size - sent))
                guard let piece = try handle.read(upToCount: wanted), !piece.isEmpty else { return .failed(.unreadable) }
                hasher.update(data: piece)
                try await connection.send(piece)
                sent += Int64(piece.count)
                progress(sent, size)
            }
            try await connection.send(Data(hasher.finalize()))

            let outcome = try await connection.receiveLine(timeout: 5 * 60)
            if let object = try? JSONSerialization.jsonObject(with: Data(outcome.utf8)) as? [String: Any],
               object["type"] as? String == "done"
            { return .sent(bytes: size) }
            return .failed(.failed("no confirmation"))
        } catch {
            return .failed(.failed(String(describing: error)))
        }
    }
}
