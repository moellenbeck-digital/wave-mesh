package waveproto_test

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/moellenbeck-digital/wave-mesh/mobile/core/internal/fixture"
	"github.com/moellenbeck-digital/wave-mesh/mobile/core/waveproto"
)

func signedFromFixture(t *testing.T) (waveproto.SignedNetmap, string) {
	t.Helper()
	contract := fixture.Load(t)
	return waveproto.SignedNetmap{
		Netmap:    contract.Netmap.Document,
		Signature: contract.Netmap.Signature,
		KeyID:     contract.Netmap.SigningPublicKey,
	}, contract.Netmap.SigningPublicKey
}

func TestVerifyReadsANetmapSignedElsewhere(t *testing.T) {
	signed, pinned := signedFromFixture(t)
	netmap, err := signed.Verify(pinned)
	if err != nil {
		t.Fatal(err)
	}
	if netmap.Version != 7 || netmap.Self.Hostname != "phone" {
		t.Fatalf("read the wrong document: %+v", netmap.Self)
	}
	if netmap.DNS.Suffix != "wave.example.com" {
		t.Fatalf("dns suffix: %q", netmap.DNS.Suffix)
	}
}

// A field this version has never heard of must not disturb verification --
// the failure that made every schema below Netmap a looseObject.
func TestVerifySurvivesAnUnknownField(t *testing.T) {
	signed, pinned := signedFromFixture(t)
	var document map[string]any
	if err := json.Unmarshal(signed.Netmap, &document); err != nil {
		t.Fatal(err)
	}
	if _, ok := document["futureField"]; !ok {
		t.Fatal("the fixture is supposed to carry a field no schema knows")
	}
	if _, err := signed.Verify(pinned); err != nil {
		t.Fatalf("an unknown field broke verification: %v", err)
	}
}

func TestVerifyRefusesAnotherSigner(t *testing.T) {
	signed, _ := signedFromFixture(t)
	other := fixture.Load(t).Keys.Machine.PublicKey
	if _, err := signed.Verify(other); err == nil {
		t.Fatal("a netmap from a different key must be refused")
	}
}

func TestEndpointFormatting(t *testing.T) {
	if got := (waveproto.Endpoint{IP: "203.0.113.7", Port: 41641}).String(); got != "203.0.113.7:41641" {
		t.Fatalf("got %q", got)
	}
	if got := (waveproto.Endpoint{IP: "fd7a:1::2", Port: 41641}).String(); got != "[fd7a:1::2]:41641" {
		t.Fatalf("got %q", got)
	}
}

// Every node's netmap carries the same signature key, so the signature alone
// does not say whose it is.
func TestVerifyForRefusesAnotherDevicesNetmap(t *testing.T) {
	signed, pinned := signedFromFixture(t)
	netmap, err := signed.Verify(pinned)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := signed.VerifyFor(pinned, netmap.Self.NodeKey); err != nil {
		t.Fatalf("refused the device's own netmap: %v", err)
	}
	if _, err := signed.VerifyFor(pinned, "someone-else"); !errors.Is(err, waveproto.ErrOtherRecipient) {
		t.Fatalf("took a netmap issued to another device: %v", err)
	}
}

func TestConfineKeepsOnlySingleWaveAddresses(t *testing.T) {
	for cidr, want := range map[string]bool{
		"10.77.0.2/32":       true,
		"100.64.3.9/32":      true,
		"fd7a:1:2::2/128":    true,
		"0.0.0.0/0":          false,
		"::/0":               false,
		"192.168.0.0/16":     false,
		"10.77.0.0/24":       false,
		"fd7a:1:2::/64":      false,
		"127.0.0.1/32":       false,
		"169.254.169.254/32": false,
		"224.0.0.251/32":     false,
		"::1/128":            false,
		"fe80::1/128":        false,
		"ff02::1/128":        false,
		"not-an-address":     false,
	} {
		if got := waveproto.IsWaveRoute(cidr); got != want {
			t.Errorf("IsWaveRoute(%q) = %v, want %v", cidr, got, want)
		}
	}

	netmap := waveproto.Netmap{Peers: []waveproto.Peer{
		{Hostname: "laptop", AllowedIPs: []string{"10.77.0.2/32", "0.0.0.0/0"}},
		{Hostname: "greedy", AllowedIPs: []string{"192.168.0.0/16"}},
	}}
	confined, refused := netmap.Confine()
	if len(confined.Peers) != 1 || len(confined.Peers[0].AllowedIPs) != 1 || confined.Peers[0].AllowedIPs[0] != "10.77.0.2/32" {
		t.Fatalf("kept the wrong peers: %+v", confined.Peers)
	}
	if len(refused) != 2 {
		t.Fatalf("refused: %v", refused)
	}
	// The netmap handed in is still whole: other readers hold it.
	if len(netmap.Peers[0].AllowedIPs) != 2 {
		t.Fatal("Confine changed the netmap it was given")
	}
}
