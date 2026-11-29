#!/usr/bin/env bash
# Real daemon + loopback backend, private service addresses, policy and removal.
set -euo pipefail
SCRIPT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
source "$(dirname "$SCRIPT_PATH")/lib.sh"
reexec_in_namespace "$@"
WORK="$(mktemp -d)"
JAR="$WORK/cookies.txt"
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$WORK"' EXIT
CONTROL="http://10.99.0.1:8080"
CLI=(bun "$REPO/apps/client/src/cli.ts")

step "two nodes, one daemon and a loopback-only application"
mount -t tmpfs tmpfs /run
mkdir -p /run/wireguard
ip link set lo up
ip netns add nodeb
ip link add veth-a type veth peer name veth-b
ip link set veth-b netns nodeb
ip addr add 10.99.0.1/24 dev veth-a
ip link set veth-a up
ip netns exec nodeb ip addr add 10.99.0.2/24 dev veth-b
ip netns exec nodeb ip link set veth-b up
ip netns exec nodeb ip link set lo up
WAVE_PORT=8080 WAVE_BASE_URL="$CONTROL" WAVE_HOST=0.0.0.0 \
  bun "$REPO/apps/control/test/e2e-server.ts" >"$WORK/control.log" 2>&1 &
curl -sf --retry 40 --retry-all-errors --retry-delay 1 "$CONTROL/healthz" >/dev/null || fail "control startup"
browser_login "$CONTROL"
start_node a "" wave0 "$CONTROL" daemon
start_node b nodeb wave1 "$CONTROL"
bun "$REPO/test/e2e/httpbackend.ts" 127.0.0.1 3000 >"$WORK/backend.log" 2>&1 &
wait_for_line "$WORK/backend.log" backend "loopback application"
if ip netns exec nodeb curl -sf --max-time 2 http://10.99.0.1:3000; then fail "backend escaped loopback"; fi

step "publish through the local socket and resolve the assigned service address"
"${CLI[@]}" serve app http://localhost:3000 --daemon "$WORK/a.waved.sock" >"$WORK/serve.log" 2>&1 || { cat "$WORK/serve.log"; fail "serve"; }
A_IP=$(tunnel_ip "" wave0)
B_IP=$(tunnel_ip nodeb wave1)
SUFFIX=$(sed -n 's/.* up as [^ ]* ([^.]*\.\([^)]*\)).*/\1/p' "$WORK/a.log" | head -1)
SERVICE_IP=""
for _ in $(seq 1 40); do
  SERVICE_IP=$(ip netns exec nodeb bun "$REPO/test/e2e/dnsquery.ts" "$B_IP" "app.$SUFFIX" 2>/dev/null || true)
  [[ -n "$SERVICE_IP" ]] && break
  sleep 0.25
done
[[ -n "$SERVICE_IP" ]] || fail "private name was not published"
reaches() { ip netns exec nodeb curl -sf --max-time 3 --resolve "app.$SUFFIX:80:$SERVICE_IP" "http://app.$SUFFIX/"; }
for _ in $(seq 1 40); do reaches >"$WORK/result" && break; sleep 0.25; done
grep -q "hello from app.$SUFFIX" "$WORK/result" || { cat "$WORK/a.log"; fail "private proxy or Host forwarding"; }
ok "HTTP backend reached over WireGuard using $SERVICE_IP"

step "non-member traffic cannot use the private listener even with an explicit route"
ip netns exec nodeb ip route add "$SERVICE_IP/32" via 10.99.0.1 dev veth-b metric 1 table 100
ip netns exec nodeb ip rule add from 10.99.0.2 lookup 100 priority 100
if ip netns exec nodeb curl -sf --interface 10.99.0.2 --max-time 3 "http://$SERVICE_IP/"; then fail "LAN source reached the private service"; fi
ip netns exec nodeb ip rule del from 10.99.0.2 lookup 100 priority 100
ok "LAN source rejected"

step "destination-specific ACL, including rejection by the userspace proxy"
WAVE_ID=$(curl -sf -b "$JAR" "$CONTROL/api/me" | jq -r '.waves[0].id')
policy() {
  curl -sf -b "$JAR" -X PUT -H 'content-type: application/json' --data "$1" "$CONTROL/api/waves/$WAVE_ID/acl" >/dev/null
}
# Keep the peers, but deny port 80. Removing the kernel table below exercises
# the userspace check used on hosts without an enforcing packet filter.
policy '{"acls":[{"src":["*"],"dst":["*"],"ports":["tcp:81"]}]}' || fail "deny policy"
for _ in $(seq 1 40); do
  nft list table inet wave-acl-wave0 >/dev/null 2>&1 && break
  sleep 0.25
done
nft delete table inet wave-acl-wave0
if reaches >/dev/null; then fail "private proxy ignored the signed policy"; fi
policy '{"acls":[{"src":["*"],"dst":["svc:app"],"ports":["tcp:80"]}]}' || fail "allow policy"
for _ in $(seq 1 40); do reaches >"$WORK/result" && break; sleep 0.25; done
grep -q "hello from app.$SUFFIX" "$WORK/result" || fail "service ACL did not allow access"
ok "signed service/port ACL enforced"

step "disconnect and reconnect with the saved mapping"
"${CLI[@]}" down --daemon "$WORK/a.waved.sock" >/dev/null
"${CLI[@]}" up --once --daemon "$WORK/a.waved.sock" >"$WORK/reconnect.log" 2>&1
for _ in $(seq 1 40); do reaches >"$WORK/result" && break; sleep 0.25; done
grep -q "hello from app.$SUFFIX" "$WORK/result" || fail "saved mapping did not return"

step "restart the whole daemon and restore the listener from disk"
kill -TERM "$(cat "$WORK/a.pid")"
wait "$(cat "$WORK/a.pid")" || true
WAVE_WIREGUARD_GO="$WG_BIN" bun "$REPO/apps/client/src/cli.ts" daemon \
  --state "$WORK/a/state.json" --interface wave0 --daemon "$WORK/a.waved.sock" \
  --group "" --wg-socket /run/wireguard/wave0.sock >"$WORK/restarted.log" 2>&1 &
echo $! >"$WORK/a.pid"
wait_for_line "$WORK/restarted.log" 'daemon listening on' "restarted daemon"
for _ in $(seq 1 60); do reaches >"$WORK/result" && break; sleep 0.25; done
grep -q "hello from app.$SUFFIX" "$WORK/result" || { cat "$WORK/restarted.log"; fail "daemon restart lost the private service"; }
ok "private mapping and listener restored without another serve command"

step "remove the last mapping"
"${CLI[@]}" serve --remove app --daemon "$WORK/a.waved.sock" >"$WORK/remove.log" 2>&1 || fail "remove"
if reaches >/dev/null; then fail "removed service still answers"; fi
grep -q 'No private local services' "$WORK/remove.log" || fail "last mapping was retained"
ok "listener and declaration removed; original localhost application unchanged"
printf '\nPASS: private loopback service, WireGuard, policy, reconnect, daemon restart and removal\n'
