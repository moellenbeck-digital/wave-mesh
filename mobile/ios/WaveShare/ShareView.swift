import SwiftUI

/// The words of the share sheet, English and German. The app's own strings live
/// in its string catalog; this extension has two screens and a handful of
/// sentences, so they sit here beside the code that shows them.
enum ShareWords {
    private static var german: Bool { Locale.current.language.languageCode?.identifier == "de" }
    private static func pick(_ en: String, _ de: String) -> String { german ? de : en }

    static var title: String { pick("Send with wave", "Mit wave senden") }
    static var chooseWave: String { pick("Wave", "Wave") }
    static var chooseTarget: String { pick("Which device should get it?", "Welches Gerät soll sie bekommen?") }
    static var offline: String { pick("offline", "offline") }
    static var cancel: String { pick("Cancel", "Abbrechen") }
    static var done: String { pick("Done", "Fertig") }
    static var noTargets: String {
        pick(
            "No other device is reachable in your waves. Open wavemesh, connect, and try again.",
            "In deinen Waves ist kein anderes Gerät erreichbar. Öffne wavemesh, verbinde dich und versuche es noch einmal."
        )
    }
    static var preparing: String { pick("Preparing the file…", "Die Datei wird vorbereitet…") }
    static func sending(_ name: String, _ to: String) -> String { pick("Sending \(name) to \(to)…", "\(name) wird an \(to) gesendet…") }
    static func sent(_ name: String, _ to: String) -> String { pick("\(name) was sent to \(to).", "\(name) wurde an \(to) gesendet.") }
    static func failure(_ failure: Filedrop.Failure, name: String, to: String) -> String {
        switch failure {
        case .declined: return pick("\(to) declined \(name).", "\(to) hat \(name) abgelehnt.")
        case .timeout:
            return pick(
                "\(to) did not answer in time, so \(name) counts as declined.",
                "\(to) hat nicht rechtzeitig geantwortet, daher gilt \(name) als abgelehnt."
            )
        case .offline: return pick("\(to) is offline.", "\(to) ist offline.")
        case .unreachable:
            return pick(
                "\(to) cannot be reached: it is offline, or the access rules of the wave do not let you reach it.",
                "\(to) ist nicht erreichbar: offline, oder die Zugriffsregeln des Waves erlauben dir den Zugriff nicht."
            )
        case .noReceiver:
            return pick(
                "\(to) is online, but the wave tray is not running there, so nothing can receive the file.",
                "\(to) ist online, aber dort läuft das wave-Tray nicht, also kann niemand die Datei annehmen."
            )
        case .unknownPeer: return pick("\(to) does not know this device in its wave.", "\(to) kennt dieses Gerät in seinem Wave nicht.")
        case .busy: return pick("\(to) is receiving other files right now. Try again in a moment.", "\(to) empfängt gerade andere Dateien. Versuche es gleich noch einmal.")
        case .noSpace: return pick("\(to) has no room for \(name).", "\(to) hat keinen Platz für \(name).")
        case .unreadable: return pick("\(name) could not be read.", "\(name) konnte nicht gelesen werden.")
        case .failed(let detail):
            return pick("Sending \(name) to \(to) failed (\(detail)).", "\(name) konnte nicht an \(to) gesendet werden (\(detail)).")
        }
    }
}

struct ShareView: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        NavigationStack {
            Group {
                switch model.phase {
                case .loading:
                    ProgressView(ShareWords.preparing)
                case .choosing:
                    if let wave = ShareTargets.selected(model.waves, label: model.chosenWave) {
                        List {
                            // Also for one wave, as in the tray.
                            Section {
                                Picker(ShareWords.chooseWave, selection: Binding(
                                    get: { wave.label },
                                    set: { model.chosenWave = $0 }
                                )) {
                                    ForEach(model.waves) { Text($0.label).tag($0.label) }
                                }
                                .pickerStyle(.menu)
                                .accessibilityIdentifier("share.wave")
                            }
                            Section(ShareWords.chooseTarget) {
                                ForEach(wave.targets) { target in
                                    Button {
                                        model.send(to: target)
                                    } label: {
                                        VStack(alignment: .leading) {
                                            Text(target.hostname)
                                            Text(target.online ? target.waveLabel : "\(target.waveLabel) — \(ShareWords.offline)")
                                                .font(.footnote)
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        Text(ShareWords.noTargets).padding()
                    }
                case .sending(let text, let fraction):
                    VStack(spacing: 16) {
                        Text(text)
                        ProgressView(value: fraction)
                    }
                    .padding()
                case .finished(let text, _):
                    Text(text).padding()
                }
            }
            .navigationTitle(ShareWords.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if case .finished = model.phase {
                        Button(ShareWords.done) { model.close() }
                    } else {
                        Button(ShareWords.cancel) { model.cancel() }
                    }
                }
            }
        }
    }
}
