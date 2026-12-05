package wavemagic

import (
	"net/netip"
	"testing"
	"time"
)

// WireGuard traffic is told apart by where it comes from, and a candidate
// list is the peer's own word: a member that names another's address must not
// get that peer's traffic handed in as its own.
func TestAnAddressInUseIsNotTakenByAClaim(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	sock := New(Options{Now: func() time.Time { return now }, Log: func(string) {}})
	address := netip.MustParseAddrPort("203.0.113.7:41641")
	honest := &peer{paths: map[string]*Path{}}
	liar := &peer{paths: map[string]*Path{}}

	// Named by both before either was heard from: the last word stands,
	// because nothing tells them apart yet.
	sock.mergeCandidates(honest, []netip.AddrPort{address}, false)
	sock.mergeCandidates(liar, []netip.AddrPort{address}, false)
	if sock.byAddress[address] != liar {
		t.Fatal("an address nobody answers from should go to whoever named it last")
	}

	// An answer from exactly that address settles it.
	honest.paths[address.String()].LastPongAt = now
	sock.claimLocked(address, honest, true)
	if sock.byAddress[address] != honest {
		t.Fatal("a pong from the address did not take it")
	}

	// From here on neither a candidate list nor an inbound packet moves it.
	sock.mergeCandidates(liar, []netip.AddrPort{address}, false)
	sock.pathFor(liar, address)
	if sock.byAddress[address] != honest {
		t.Fatal("a claim took an address another peer is answering from")
	}

	// Until the peer behind it has stopped answering: addresses do change hands.
	now = now.Add(pathTimeout + time.Second)
	sock.mergeCandidates(liar, []netip.AddrPort{address}, false)
	if sock.byAddress[address] != liar {
		t.Fatal("an address nobody answers from any more stayed with its old holder")
	}
}
