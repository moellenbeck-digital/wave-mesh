// The one place that says which wireguard-go wave-mesh ships (D17).
//
// It is the upstream module with a replace onto our fork, which is upstream
// plus the hybrid post-quantum handshake (branch wave/hybrid-handshake of
// moellenbeck-digital/wireguard-go). Everything that builds the binary builds
// it from here: scripts/build-clients.sh (release archives), the connector,
// pier and Synology images, the release workflows and test/e2e. The mobile
// core links the same fork and carries the same replace; a test in
// scripts/wireguard-go.test.ts keeps the two lines equal.
//
//   cd scripts/wireguard-go && go build -trimpath -o <out> golang.zx2c4.com/wireguard
//
// To move the pin: rebase the fork branch onto the new upstream commit, push,
// and put the new pseudo-version into both replace lines.
module wave-mesh/wireguard-go-build

go 1.24.0

tool golang.zx2c4.com/wireguard

require (
	golang.org/x/crypto v0.37.0 // indirect
	golang.org/x/net v0.39.0 // indirect
	golang.org/x/sys v0.32.0 // indirect
	golang.zx2c4.com/wintun v0.0.0-20230126152724-0fa3db229ce2 // indirect
	golang.zx2c4.com/wireguard v0.0.0-20260522210424-ecfc5a8d5446 // indirect
)

replace golang.zx2c4.com/wireguard => github.com/moellenbeck-digital/wireguard-go v0.0.0-20261208113114-c17a3768f96b
