package waveproto

import "net/netip"

// IsWaveRoute says whether an entry of a peer's allowed addresses may become
// a route on this device.
//
// A wave is made of single addresses: every device has one per family, and so
// has every service. That is all the control server ever puts into a netmap,
// and it is all this device takes from one. Anything wider is not a wave
// address but a claim on somebody else's network -- 0.0.0.0/0 sends every
// packet of this phone to a peer -- and a signature does not make it less of
// one: the server that signs is exactly what must not be able to do that.
// Addresses that are never a host elsewhere are refused for the same reason.
func IsWaveRoute(cidr string) bool {
	prefix, err := netip.ParsePrefix(cidr)
	if err != nil {
		return false
	}
	address := prefix.Addr()
	if prefix.Bits() != address.BitLen() {
		return false
	}
	if address.IsUnspecified() || address.IsLoopback() || address.IsLinkLocalUnicast() || address.IsMulticast() {
		return false
	}
	if address.Is4() {
		// "This network", and everything reserved above multicast.
		first := address.As4()[0]
		return first != 0 && first < 224
	}
	return true
}

// Confine takes everything out of a netmap that is not a wave address, and
// says what it took.
//
// Done once, before anything reads the netmap: WireGuard's allowed addresses
// and the routes handed to the platform are both written from the peers'
// allowed addresses. A peer left with no address is left out altogether.
func (n Netmap) Confine() (Netmap, []string) {
	var refused []string
	peers := make([]Peer, 0, len(n.Peers))
	for _, peer := range n.Peers {
		kept := make([]string, 0, len(peer.AllowedIPs))
		for _, cidr := range peer.AllowedIPs {
			if IsWaveRoute(cidr) {
				kept = append(kept, cidr)
			} else {
				refused = append(refused, cidr+" ("+peer.Hostname+")")
			}
		}
		if len(kept) == 0 {
			continue
		}
		peer.AllowedIPs = kept
		peers = append(peers, peer)
	}
	if len(refused) == 0 {
		return n, nil
	}
	n.Peers = peers
	return n, refused
}
