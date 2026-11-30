#!/usr/bin/env bash
#
# deploy/synology end to end, as it would run on the NAS but on this Docker
# host's kernel: the image (and that a broken nftables flavour of iptables is
# passed over for the legacy one), the compose file, login with a pre-auth key, the
# static service list, forwarding through Caddy to stand-in services, the drop
# for everything else (before the connector ran at all, before the first sync and
# after it stops), the daemon's forwarding gate at a first login without a
# control server, after its stop (also while the xtables lock is held), its
# restart and a SIGKILL, a policy enforced with iptables-legacy on the
# connector, a held xtables lock, and a clean stop.
# A second device in the wave does the asking.
#
#   ./test/e2e/synology.sh
#
# Needs Docker with compose. Builds the image for the host's architecture.
# WAVE_SUBNET_PREFIX (default 172.31.250) where that range is taken.
# WAVE_E2E_KEEP=1 leaves the stack running.
# WAVE_E2E_LOCK_STOP="20 60" runs only the stops under an xtables lock held that
# many seconds, once the stack is up, and reports every one before it ends.
# WAVE_E2E_PLATFORM=linux/amd64 builds the image under test for that platform,
# to run it emulated; everything around it stays the host's.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
work="$(mktemp -d)"

step() { printf '\n== %s\n' "$*"; }
ok()   { printf '  ok %s\n' "$*"; }

export WAVE_E2E_REPO="$repo"
compose() {
  docker compose -p wave-e2e-synology --env-file "$work/env" \
    -f "$repo/deploy/synology/docker-compose.yml" -f "$here/synology/override.yml" "$@"
}
fail() {
  printf 'FAIL: %s\n' "$*"
  compose logs --tail 40 daemon connector login peer-daemon 2>&1 || true
  exit 1
}
cleanup() {
  [[ "${WAVE_E2E_KEEP:-0}" == "1" ]] || compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

write_env() { # <auth key>
  cat >"$work/env" <<ENV
WAVE_IMAGE=wave-e2e-synology:latest
WAVE_CONTROL_URL=http://control:8080
WAVE_AUTH_KEY=$1
WAVE_DOMAIN=robin.wave.internal
WAVE_SERVICES=ha,paperless,openclaw
WAVE_SERVICES_NO_TLS=ha,paperless,openclaw
WAVE_SYNC_INTERVAL_MS=5000
WAVE_BACKEND_PORTS=80,443,8443
HA_UPSTREAM=stub-ha:8123
PAPERLESS_UPSTREAM=stub-paperless:8777
OPENCLAW_UPSTREAM=192.0.2.10:18789
WAVE_SUBNET_PREFIX=${WAVE_SUBNET_PREFIX:-172.31.250}
ENV
}

# Retries a check for up to a minute.
until_ok() { # <what> <command...>
  local what="$1"
  shift
  for _ in $(seq 1 60); do
    "$@" >/dev/null 2>&1 && { ok "$what"; return 0; }
    sleep 1
  done
  fail "$what"
}

step "image"
platform=(${WAVE_E2E_PLATFORM:+--platform "$WAVE_E2E_PLATFORM"})
docker build -q ${platform[@]+"${platform[@]}"} -f "$repo/deploy/synology/Dockerfile" -t wave-synology:e2e "$repo" >/dev/null
docker build -q ${platform[@]+"${platform[@]}"} --build-arg IMAGE=wave-synology:e2e -t wave-e2e-synology:latest "$here/synology" >/dev/null
ok "built for $(docker image inspect -f '{{.Os}}/{{.Architecture}}' wave-e2e-synology:latest)"

step "iptables in the image"
for tool in iptables ip6tables iptables-restore; do
  version=$(docker run --rm wave-synology:e2e "$tool" --version)
  grep -q '(legacy)' <<<"$version" || fail "$tool is not the legacy flavour: $version"
done
ok "iptables is the legacy flavour"
for flavour in real said; do
  docker run --rm --cap-add NET_ADMIN -v "$here/synology/nft-broken.sh:/nft-broken.sh:ro" \
    wave-synology:e2e sh /nft-broken.sh "$flavour" || fail "a broken nftables flavour ($flavour)"
  ok "an nftables flavour that cannot work ($flavour): iptables-legacy is taken"
done

step "control server and a wave"
write_env unset
compose up -d control tool >/dev/null 2>&1 || fail "control did not start"
web() { compose exec -T tool curl -s -b /tmp/jar -c /tmp/jar "$@"; }
until_ok "control server is up" web -f http://control:8080/healthz
redirect=$(web -o /dev/null -w '%{redirect_url}' http://control:8080/auth/dev/start)
state=$(sed -n 's/.*state=\([^&]*\).*/\1/p' <<<"$redirect")
web -o /dev/null "http://control:8080/auth/dev/callback?code=robin%40example.com&state=$state"
web -o /dev/null -X POST http://control:8080/waves \
  --data-urlencode name=robin --data-urlencode suffix=robin.wave.internal
wave_id=$(web http://control:8080/api/me | sed -n 's/.*"waves":\[{"id":"\([^"]*\)".*/\1/p')
[[ -n "$wave_id" ]] || fail "no wave: $(web http://control:8080/api/me)"
auth_key() { web -X POST "http://control:8080/__e2e/auth-key?wave=$wave_id" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p'; }
ok "wave $wave_id"

connector_says() { compose logs connector 2>&1 | grep -qE "$1"; }
# Asked of the daemon's container: same network, and there when the connector is not.
saved() { compose exec -T daemon sh -c 'iptables-legacy-save; ip6tables-legacy-save'; }
only_the_drop() {
  local all
  all=$(saved)
  [[ $(grep -c '^-A WAVE-CONN-FWD -i wave+ -j DROP$' <<<"$all") == 2 ]] &&
    [[ $(grep -c '^-A WAVE-CONN-FWD ' <<<"$all") == 2 ]] &&
    [[ $(grep -c '^-A FORWARD -j WAVE-CONN-FWD$' <<<"$all") == 2 ]] &&
    ! grep -qE 'WAVE-CONN-(PRE|POST)' <<<"$all"
}

daemon_says() { compose logs daemon 2>&1 | grep -E "$1" >/dev/null; }
# The daemon's gate, whole, in both families: the drop and both ways into it.
# Asked of the connector's container, which is there when the daemon is not.
gated() {
  local all
  all=$(compose exec -T connector sh -c 'iptables-legacy-save; ip6tables-legacy-save') &&
    [[ $(grep -cx -- '-A WAVE-GATE-wave0 -j DROP' <<<"$all") == 2 ]] &&
    [[ $(grep -cx -- '-A FORWARD -i wave0 -j WAVE-GATE-wave0' <<<"$all") == 2 ]] &&
    [[ $(grep -c -- '^-A INPUT -i wave0 .*--ctstate DNAT.* -j WAVE-GATE-wave0$' <<<"$all") == 2 ]]
}
ungated() {
  local all
  all=$(compose exec -T connector sh -c 'iptables-legacy-save; ip6tables-legacy-save') &&
    ! grep -q 'WAVE-GATE' <<<"$all"
}
# By hand, so that a gate seen afterwards is one the next daemon put there.
remove_gate() {
  compose exec -T connector sh -ec '
    for tool in iptables-legacy ip6tables-legacy; do
      $tool -w 10 -D FORWARD -i wave0 -j WAVE-GATE-wave0
      $tool -w 10 -D INPUT -i wave0 -m conntrack --ctstate DNAT --ctdir ORIGINAL -j WAVE-GATE-wave0
      $tool -w 10 -F WAVE-GATE-wave0
      $tool -w 10 -X WAVE-GATE-wave0
    done' || fail "could not remove the gate by hand: $(saved)"
  ungated || fail "the gate is still there: $(saved)"
}

step "the NAS stack, not yet in the wave"
write_env "$(auth_key)"
# A fresh network namespace with the connector never started: the daemon's
# command puts the drop in before there is any tunnel.
compose up -d --no-deps net daemon >"$work/up.log" 2>&1 || { tail -30 "$work/up.log"; fail "the daemon did not start"; }
until_ok "daemon alone, fresh namespace: the drop is in, nothing else" only_the_drop
compose up -d --no-deps net daemon connector >"$work/up.log" 2>&1 || { tail -30 "$work/up.log"; fail "the stack did not start"; }
until_ok "connector forwards with iptables-legacy" connector_says 'forwarding with iptables \(iptables\)'
until_ok "before the first sync: the drop is in, nothing else" only_the_drop

step "a first login while the control server cannot be reached"
ungated || fail "a gate before anybody logged in: $(saved)"
# Paused, not stopped: its database lives in memory.
compose pause control >/dev/null 2>&1
compose up -d --no-deps net daemon connector login >"$work/up.log" 2>&1 || { tail -30 "$work/up.log"; fail "login did not start"; }
until_ok "first login: forwarding from wave0 is shut" gated
until_ok "the daemon is waiting for the control server" daemon_says 'control server not reachable'
gated || fail "the gate went while waiting: $(saved)"
ok "still shut while it waits"
compose unpause control >/dev/null 2>&1

step "joining"
compose up -d net daemon login connector caddy stub-ha stub-paperless foreign >"$work/up.log" 2>&1 || { tail -30 "$work/up.log"; fail "the stack did not start"; }
until_ok "services declared from WAVE_SERVICES" connector_says 'services: ha '
until_ok "rules applied" connector_says "forwarding wave0 to ${WAVE_SUBNET_PREFIX:-172.31.250}.10"
# Held in a variable: `grep -q` ending a pipe early counts as a failure here.
all=$(saved)
grep -q -- '--dport 8443 -j DNAT' <<<"$all" || fail "WAVE_BACKEND_PORTS did not reach the connector: $all"
ok "WAVE_BACKEND_PORTS reaches the connector"
for service in net daemon connector caddy; do
  docker inspect -f '{{.HostConfig.SecurityOpt}}' "$(compose ps -q "$service")" | grep -q 'no-new-privileges' ||
    fail "$service runs without no-new-privileges"
done
ok "no-new-privileges on the running stack"
address_of() { compose logs connector 2>&1 | grep -oE "services: .*" | tail -1 | grep -oE "$1 [0-9.]+" | cut -d' ' -f2; }
ha=$(address_of ha)
paperless=$(address_of paperless)
ok "ha $ha, paperless $paperless"

step "a second device"
compose up -d peer peer-daemon peer-curl >"$work/up.log" 2>&1 || { tail -30 "$work/up.log"; fail "the second device did not start"; }
key=$(auth_key)
peer_login() { compose exec -T peer-daemon sh -c "test -S /run/wave/waved.sock && wave login http://control:8080 --auth-key $key"; }
until_ok "joined" peer_login

fetch() { # <name> <address>
  compose exec -T peer-curl curl -s -m 3 --resolve "$1.robin.wave.internal:80:$2" "http://$1.robin.wave.internal/"
}
answers() { [[ "$(fetch "$1" "$2")" == "$3" ]]; }

step "through the tunnel, the connector and Caddy"
until_ok "ha answers" answers ha "$ha" stub-ha
until_ok "paperless answers" answers paperless "$paperless" stub-paperless

# The daemon's gate in one family: the drop and both ways into it.
gate_of() { # <iptables-legacy|ip6tables-legacy>
  local all
  all=$(compose exec -T connector "$1-save") &&
    grep -qx -- '-A WAVE-GATE-wave0 -j DROP' <<<"$all" &&
    grep -qx -- '-A FORWARD -i wave0 -j WAVE-GATE-wave0' <<<"$all" &&
    grep -q -- '^-A INPUT -i wave0 .*--ctstate DNAT.* -j WAVE-GATE-wave0$' <<<"$all"
}
daemon_peers() { compose exec -T daemon wg show wave0 peers 2>/dev/null | grep -c . || true; }

# One try at the gate waits 10 s for the lock in each family and gives up; the
# stop has far longer, and must use it. Reports what it found; false where the
# gate was not shut behind the daemon.
lock_stop() { # <seconds the lock is held>
  local held=$1 code=0 since before took v4=open v6=open peers_during="not asked" daemon_id status
  step "the daemon is stopped while the xtables lock is held for $held s"
  ungated || fail "a gate before the stop: $(saved)"
  [[ $(daemon_peers) -gt 0 ]] || fail "no peer before the stop"
  daemon_id=$(compose ps -q daemon)
  # Held from the connector's container: the daemon's goes with the stop.
  compose exec -d connector flock /run/wave/xtables.lock sleep "$held"
  sleep 1
  compose exec -T daemon iptables-legacy -w 1 -S >/dev/null 2>&1 || code=$?
  [[ $code == 4 ]] || fail "the lock is not held (exit $code)"
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  before=$SECONDS
  compose stop daemon >/dev/null 2>&1 &
  local stopping=$!
  # Behind the first try of both families, and with the lock still held.
  if ((held >= 40)); then
    sleep 30
    peers_during=$(daemon_peers)
    docker inspect -f '{{.State.Running}}' "$daemon_id" | grep -q true || peers_during="daemon gone"
  fi
  wait "$stopping" || fail "compose stop"
  took=$((SECONDS - before))
  # Whatever the daemon left: the lock may outlast it.
  while ! compose exec -T connector iptables-legacy -w 1 -S >/dev/null 2>&1; do sleep 1; done
  gate_of iptables-legacy && v4=shut
  gate_of ip6tables-legacy && v6=shut
  status=$(docker inspect -f '{{.State.ExitCode}}' "$daemon_id")
  printf '  lock %s s: stop took %s s, exit %s, gate IPv4 %s, IPv6 %s, peers 30 s into the stop: %s\n' \
    "$held" "$took" "$status" "$v4" "$v6" "$peers_during"
  compose logs --since "$since" daemon 2>&1 | grep -E 'could not be shut|in the time a stop has|peers could not' |
    cut -c1-220 | sed 's/^/    /' || true
  local good=1
  [[ $v4 == shut && $v6 == shut && $status == 0 ]] || good=0
  ((took >= held - 3 && took < held + 60)) || good=0
  [[ $peers_during == "not asked" || $peers_during == 0 ]] || good=0
  compose start daemon >/dev/null 2>&1
  until_ok "ha answers once the daemon is back" answers ha "$ha" stub-ha
  ungated || fail "the gate stayed after the policy was applied: $(saved)"
  if ((good)); then
    ok "lock held $held s: forwarding from wave0 shut in both families"
  else
    printf '  NOT SHUT or not as expected after a lock of %s s\n' "$held"
    return 1
  fi
}

if [[ -n "${WAVE_E2E_LOCK_STOP:-}" ]]; then
  printf '\n  image under test runs as %s\n' "$(compose exec -T daemon uname -m)"
  result=0
  for held in $WAVE_E2E_LOCK_STOP; do lock_stop "$held" || result=1; done
  ((result == 0)) || fail "a stop under a held lock left forwarding open"
  printf '\nPASS: every stop under a held xtables lock shut forwarding\n'
  exit 0
fi

step "a foreign target behind the NAS network"
foreign=$(compose exec -T foreign sh -c "ip -4 -o addr show eth0 | awk '{print \$4}' | cut -d/ -f1")
[[ -n "$foreign" ]] || fail "no address for the foreign target"
compose exec -T foreign iptables-legacy -I INPUT -i eth0 -p tcp --syn || fail "no counter on the foreign target"
syns() { compose exec -T foreign iptables-legacy -nvxL INPUT | awk 'NR==3 {print $1}'; }
# What no wave client does by itself: the second device routes the foreign
# address into its tunnel, towards the connector.
probe() { # <port>...
  compose exec -T peer-daemon sh -ec "
    key=\$(wg show wave0 allowed-ips | grep -F '$ha/32' | cut -f1)
    list=\$(wg show wave0 allowed-ips | grep -F \"\$key\" | cut -f2 | tr ' ' ',')
    wg set wave0 peer \"\$key\" allowed-ips \"\$list,$foreign/32\"
    ip route replace $foreign/32 dev wave0
    ip route get $foreign | grep -q 'dev wave0'
  " || fail "could not route the foreign address into the tunnel"
  for port in "$@"; do
    compose exec -T peer-curl curl -s -m 3 -o /dev/null "http://$foreign:$port/" || true
  done
}
probe 9999 80
[[ $(syns) == 0 ]] || fail "the foreign target got $(syns) SYNs with the connector running"
ok "connector running: no SYN arrives"
compose stop connector >/dev/null 2>&1
log=$(compose logs connector 2>&1)
grep -q 'forwarding rules removed, the drop for the tunnel stays' <<<"$log" ||
  fail "the connector did not say it removed its rules"
only_the_drop || fail "after the stop: $(saved)"
ok "connector stopped: the drop stays, the DNAT is gone"
probe 9999 80
[[ $(syns) == 0 ]] || fail "the foreign target got $(syns) SYNs with the connector stopped"
answers ha "$ha" stub-ha && fail "ha answered without a connector"
ok "connector stopped: no SYN arrives"
# Control: without the drop the same probe gets through, so the zero above means something.
compose exec -T daemon iptables-legacy -D FORWARD -j WAVE-CONN-FWD || fail "removing the jump"
probe 9999
compose exec -T daemon iptables-legacy -I FORWARD 1 -j WAVE-CONN-FWD || fail "restoring the jump"
[[ $(syns) -gt 0 ]] || fail "the probe does not reach the foreign target even without the drop"
ok "control: without the drop $(syns) SYN(s) arrive"
compose start connector >/dev/null 2>&1
until_ok "ha answers once the connector is back" answers ha "$ha" stub-ha

step "a held xtables lock"
compose stop connector >/dev/null 2>&1
compose exec -d daemon flock /run/wave/xtables.lock sleep 8
sleep 1
# 1.8.9 blocks for good without -w, so the control asks with the shortest wait.
code=0
compose exec -T daemon iptables-legacy -w 1 -S >/dev/null 2>&1 || code=$?
[[ $code == 4 ]] || fail "the lock is not held (exit $code)"
ok "held: another writer gets exit code 4"
compose start connector >/dev/null 2>&1
until_ok "the connector waits for it and applies" answers ha "$ha" stub-ha
log=$(compose logs connector 2>&1)
grep -qi 'xtables lock' <<<"$log" && fail "the connector ran into the lock"
ok "no lock complaint"

step "a policy, enforced on the connector with iptables"
policy() { # <json>
  [[ $(web -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: application/json' \
    --data "$1" "http://control:8080/api/waves/$wave_id/acl") == 200 ]] || fail "setting the policy"
}
rules() { compose exec -T connector iptables-legacy-save; }
has_rule() { rules | grep -qE "$1"; }
policy '{"acls":[{"src":["*"],"dst":["svc:ha"],"ports":["tcp:443"]}]}'
until_ok "policy chain is in" has_rule '^-A PREROUTING -i wave0 -j WAVE-ACL-wave0'
until_ok "the granted port is in the chain" has_rule '^-A WAVE-ACL-wave0 .*--dport 443 -j RETURN'
sleep 3
answers ha "$ha" stub-ha && fail "ha:80 answered although only 443 is granted"
ok "ha:80 is dropped"
compose logs daemon 2>&1 | grep -q 'NOT enforced' && fail "the daemon says the policy is not enforced"
compose logs daemon 2>&1 | grep -q 'policy enforced' || fail "the daemon does not say the policy is enforced"
ok "the daemon reports it enforced"
policy '{"acls":[{"src":["*"],"dst":["svc:ha"],"ports":["tcp:80"]}]}'
until_ok "ha answers once 80 is granted" answers ha "$ha" stub-ha
answers paperless "$paperless" stub-paperless && fail "paperless answered although no rule names it"
ok "paperless stays closed"

step "restarts leave one set of rules"
compose restart connector >/dev/null 2>&1
until_ok "ha answers after a connector restart" answers ha "$ha" stub-ha
[[ $(rules | grep -c '^-A PREROUTING -j WAVE-CONN-PRE') == 1 ]] || fail "not exactly one jump: $(rules)"
ungated || fail "a gate under a policy that holds: $(rules)"
compose stop daemon >/dev/null 2>&1
gated || fail "no forwarding gate after the daemon stopped: $(rules)"
ok "daemon stopped: forwarding from wave0 is shut"
remove_gate
# Without a control server the daemon gets no netmap: it has to shut, and wait.
compose pause control >/dev/null 2>&1
compose start daemon >/dev/null 2>&1
until_ok "daemon restarted, no netmap: it shut forwarding itself" gated
sleep 5
gated || fail "the gate went without a netmap: $(rules)"
rules | grep -q 'j WAVE-CONN-PRE' || fail "the daemon's restart took the connector's paths away: $(rules)"
ok "still shut after 5 s, the connector's paths kept"
compose unpause control >/dev/null 2>&1
until_ok "ha answers after a daemon restart" answers ha "$ha" stub-ha
ungated || fail "the gate stayed after the policy was applied: $(rules)"
ok "the first netmap's policy opened it"

lock_stop 25 || fail "a stop under a held lock"

step "the daemon is killed while the control server cannot be reached"
compose pause control >/dev/null 2>&1
compose kill -s KILL daemon >/dev/null 2>&1
# Nothing of the daemon's ran on the way down.
ungated || fail "a gate right after SIGKILL: $(rules)"
ok "killed: no gate, as nobody could set one"
compose start daemon >/dev/null 2>&1
until_ok "the next daemon shuts forwarding from wave0" gated
sleep 5
gated || fail "the gate went without a netmap: $(rules)"
rules | grep -q 'j WAVE-CONN-PRE' || fail "the daemon's restart took the connector's paths away: $(rules)"
ok "still shut after 5 s, the connector's paths kept"
compose unpause control >/dev/null 2>&1
until_ok "ha answers after the killed daemon is back" answers ha "$ha" stub-ha
ungated || fail "the gate stayed after the policy was applied: $(rules)"
[[ $(rules | grep -c 'j WAVE-ACL-wave0') == 1 ]] || fail "not exactly one policy jump: $(rules)"
ok "opened again, one jump each"

step "stopping takes the way out and leaves the drop"
compose stop connector >/dev/null 2>&1
only_the_drop || fail "after the stop: $(saved)"
ok "only the drop is left of the connector"
compose exec -T daemon wave down >"$work/down.log" 2>&1 || fail "wave down: $(cat "$work/down.log")"
policy_gone() {
  local all
  all=$(saved) && ! grep -qE 'WAVE-(ACL|GATE)' <<<"$all"
}
until_ok "wave down takes the policy chain and the gate out too" policy_gone
compose exec -T daemon sh -c 'ip link show wave0' >/dev/null 2>&1 && fail "wave0 is still there"
ok "wave0 is gone"

printf '\nPASS: deploy/synology end to end with iptables-legacy\n'
