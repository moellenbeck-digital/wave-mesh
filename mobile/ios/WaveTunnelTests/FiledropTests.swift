import XCTest

/// Filedrop on the phone (#230): the pure parts of the sender -- what goes on
/// the wire, how an answer reads, who is offered. The transfer itself needs a
/// receiver and a tunnel; it is accepted by hand on a device.
final class FiledropTests: XCTestCase {
    func testTheOfferIsOneJSONLine() throws {
        let line = Filedrop.offerLine(name: "Bericht Ä.pdf", size: 3_200_000_000)
        XCTAssertEqual(line.last, 0x0a)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: line.dropLast()) as? [String: Any])
        XCTAssertEqual(object["type"] as? String, "offer")
        XCTAssertEqual(object["v"] as? Int, 1)
        XCTAssertEqual(object["name"] as? String, "Bericht Ä.pdf")
        // Beyond 32 bits: a multi-gigabyte file must not wrap.
        XCTAssertEqual((object["size"] as? NSNumber)?.int64Value, 3_200_000_000)
    }

    func testReadsTheReceiversAnswers() {
        XCTAssertEqual(Filedrop.parseAnswer(#"{"type":"accept"}"#), .accept)
        XCTAssertEqual(Filedrop.parseAnswer(#"{"type":"reject","reason":"timeout"}"#), .reject("timeout"))
        XCTAssertEqual(Filedrop.parseAnswer(#"{"type":"reject"}"#), .reject("declined"))
        XCTAssertEqual(Filedrop.parseAnswer("nonsense"), .invalid)
        XCTAssertEqual(Filedrop.parseAnswer(#"{"type":"done"}"#), .invalid)
    }

    func testEveryRefusalHasItsOwnFailure() {
        XCTAssertEqual(Filedrop.failure(forReject: "declined"), .declined)
        XCTAssertEqual(Filedrop.failure(forReject: "timeout"), .timeout)
        XCTAssertEqual(Filedrop.failure(forReject: "unknown-peer"), .unknownPeer)
        XCTAssertEqual(Filedrop.failure(forReject: "busy"), .busy)
        XCTAssertEqual(Filedrop.failure(forReject: "no-space"), .noSpace)
        XCTAssertEqual(Filedrop.failure(forReject: "weird"), .failed("weird"))
    }

    func testASilenceIsOfflineOnlyWhenTheWaveSaidSo() {
        XCTAssertEqual(Filedrop.connectFailure(refused: true, reportedOnline: false), .noReceiver)
        XCTAssertEqual(Filedrop.connectFailure(refused: false, reportedOnline: false), .offline)
        XCTAssertEqual(Filedrop.connectFailure(refused: false, reportedOnline: true), .unreachable)
    }

    func testOffersTheDevicesOfTheWavesThatAreOn() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "status", withExtension: "json"))
        let status = try JSONDecoder().decode(Status.self, from: Data(contentsOf: url))
        let targets = ShareTargets.from(status)
        // Only the first wave is on and has a peer; the others are paused or ended.
        XCTAssertEqual(targets.map(\.hostname), ["laptop"])
        XCTAssertEqual(targets.first?.address, "10.77.0.2")
        XCTAssertEqual(targets.first?.waveLabel, "a.wave.example.com")
        XCTAssertEqual(targets.first?.online, true)
    }

    private func target(_ wave: String, _ host: String, online: Bool = true) -> ShareTarget {
        ShareTarget(waveLabel: wave, hostname: host, dnsName: "\(host).\(wave)", address: "10.0.0.\(host.count)", online: online)
    }

    func testTheDropDownHasEachWaveOnceByName() {
        let waves = ShareTargets.byWave([target("work", "a"), target("Home", "b"), target("work", "c"), target("alpha", "d")])
        XCTAssertEqual(waves.map(\.label), ["alpha", "Home", "work"])
    }

    func testAWaveListsOnlyItsOwnDevicesInTheOrderTheyCame() {
        // ShareTargets.from has put the online ones first; the grouping keeps that.
        let waves = ShareTargets.byWave([
            target("work", "x"), target("home", "y"), target("work", "z", online: false), target("home", "w", online: false),
        ])
        let work = waves.first { $0.label == "work" }
        XCTAssertEqual(work?.targets.map(\.hostname), ["x", "z"])
        XCTAssertEqual(work?.targets.map(\.online), [true, false])
        XCTAssertEqual(waves.first { $0.label == "home" }?.targets.map(\.hostname), ["y", "w"])
    }

    func testTheFirstWaveIsChosenUntilAnotherIs() {
        let waves = ShareTargets.byWave([target("work", "a"), target("home", "b")])
        XCTAssertEqual(ShareTargets.selected(waves, label: nil)?.label, "home")
        XCTAssertEqual(ShareTargets.selected(waves, label: "work")?.label, "work")
        // A name that is gone (say, the status changed) falls back to the first.
        XCTAssertEqual(ShareTargets.selected(waves, label: "gone")?.label, "home")
    }

    func testOneWaveStillMakesAChoiceAndNoDeviceMakesNone() {
        let one = ShareTargets.byWave([target("work", "a")])
        XCTAssertEqual(one.count, 1)
        XCTAssertEqual(ShareTargets.selected(one, label: nil)?.label, "work")
        XCTAssertEqual(ShareTargets.byWave([]), [])
        XCTAssertNil(ShareTargets.selected([], label: nil))
    }
}
