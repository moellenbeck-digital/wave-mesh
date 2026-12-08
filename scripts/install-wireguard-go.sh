#!/usr/bin/env bash
# Builds the wireguard-go that wave-mesh ships -- our fork with the hybrid
# post-quantum handshake (D17), pinned in scripts/wireguard-go/go.mod -- and
# puts it where `go install` would have: $GOBIN, else $GOPATH/bin, as
# `wireguard`. That is the name the E2E scripts and findWireguardGo() look for.
#
# Replaces `go install golang.zx2c4.com/wireguard@…`: that would fetch plain
# upstream, which rejects the `hybrid=` UAPI key, and the tunnel the tests prove
# would not be the tunnel the release ships.
#
#   scripts/install-wireguard-go.sh [<output file>]
set -euo pipefail
module="$(cd "$(dirname "${BASH_SOURCE[0]}")/wireguard-go" && pwd)"
bin="$(go env GOBIN)"
[[ -n "$bin" ]] || bin="$(go env GOPATH)/bin"
out="${1:-$bin/wireguard}"
mkdir -p "$(dirname "$out")"
(cd "$module" && CGO_ENABLED=0 go build -trimpath -o "$out" golang.zx2c4.com/wireguard)
echo "wireguard-go ($(cd "$module" && go list -m -f '{{.Replace.Path}}@{{.Replace.Version}}' golang.zx2c4.com/wireguard)) -> $out"
