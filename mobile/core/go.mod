module github.com/moellenbeck-digital/wave-mesh/mobile/core

go 1.27.1

require (
	github.com/coder/websocket v1.8.15
	golang.org/x/crypto v0.57.0
	golang.org/x/sys v0.48.0
	golang.zx2c4.com/wireguard v0.0.0-20260522210424-ecfc5a8d5446
)

require (
	golang.org/x/mobile v0.0.0-20260908204917-8b95e45f8d3e // indirect
	golang.org/x/mod v0.41.0 // indirect
	golang.org/x/net v0.59.0 // indirect
	golang.org/x/sync v0.23.0 // indirect
	golang.org/x/tools v0.50.0 // indirect
	golang.zx2c4.com/wintun v0.0.0-20230126152724-0fa3db229ce2 // indirect
)

tool (
	golang.org/x/mobile/cmd/gobind
	golang.org/x/mobile/cmd/gomobile
)

// Our fork with the hybrid post-quantum handshake (D17). The same line stands
// in scripts/wireguard-go/go.mod, which builds the desktop binary;
// scripts/wireguard-go.test.ts keeps the two equal.
replace golang.zx2c4.com/wireguard => github.com/moellenbeck-digital/wireguard-go v0.0.0-20261208113114-c17a3768f96b
