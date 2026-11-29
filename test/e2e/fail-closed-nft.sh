#!/usr/bin/env bash
#
# Failing closed with a real nft and real packets: nothing from the tunnel
# reaches a service address until the daemon has applied a netmap's policy --
# at a start, after a refused policy, after the daemon stops or dies
# (iptables/gate.ts; iptables.sh runs the same with iptables-legacy).
#
#   ./test/e2e/docker/run.sh fail-closed-nft.sh
#
# Needs root, because it writes netfilter rules and sysctls: everything happens
# in a network namespace of its own.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[[ $(id -u) == 0 ]] || { echo "run it through docker/run.sh"; exit 1; }
command -v nft >/dev/null || { echo "nft is needed"; exit 1; }
cd "$here/../.."
exec unshare --net --mount sh -c \
  'mount -t tmpfs tmpfs /run && exec bun test/e2e/iptables/gate.ts nft'
