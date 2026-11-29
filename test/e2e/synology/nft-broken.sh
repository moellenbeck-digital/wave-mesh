#!/bin/sh
#
# Runs inside the Synology image (synology.sh): `iptables` as the nftables
# flavour on a kernel without nf_tables, which ends with exit code 4 and "Could
# not fetch rule set generation id". The legacy flavour has to be taken then --
# asked for by name too -- and the drop has to be in its tables.
#
#   nft-broken.sh real   the image's own iptables-nft, without the capability it
#                        needs: it fails at its first question to the kernel
#   nft-broken.sh said   the words of a DS920+ (Invalid argument), from a script
set -eu
flavour="${1:?real or said}"
fail() { printf 'FAIL: %s\n' "$*"; exit 1; }

shim=/tmp/nft-broken
mkdir -p "$shim"
for family in iptables ip6tables; do
  for name in "$family" "$family-restore"; do
    case "$flavour" in
      real)
        real="/usr/sbin/$family-nft${name#"$family"}"
        printf '#!/bin/sh\nexec setpriv --bounding-set=-net_admin --inh-caps=-net_admin %s "$@"\n' "$real"
        ;;
      said)
        printf '#!/bin/sh\necho "%s v1.8.9 (nf_tables): Could not fetch rule set generation id: Invalid argument" >&2\nexit 4\n' "$name"
        ;;
      *) fail "real or said, not $flavour" ;;
    esac >"$shim/$name"
    chmod +x "$shim/$name"
  done
done
export PATH="$shim:$PATH"

for family in iptables ip6tables; do
  code=0
  said=$("$family" -w 10 -t filter -S 2>&1) || code=$?
  [ "$code" = 4 ] || fail "$family: exit code $code, not 4: $said"
  case "$said" in
    *"Could not fetch rule set generation id"*) ;;
    *) fail "$family says something else: $said" ;;
  esac
  printf '  %s: exit 4, %s\n' "$family" "$said"
done

for mode in auto iptables; do
  out=$(WAVE_NETFILTER=$mode timeout 60 wave-connector guard 2>&1) || fail "guard ($mode): $out"
  case "$out" in
    *"forwarding with iptables (iptables-legacy): the drop for wave+ is in place"*) ;;
    *) fail "guard ($mode) took: $out" ;;
  esac
  for save in iptables-legacy ip6tables-legacy; do
    rules=$("$save" -w 10 -S)
    printf '%s\n' "$rules" | grep -qx -- '-A WAVE-CONN-FWD -i wave+ -j DROP' || fail "no drop ($save): $rules"
    "$save" -w 10 -D FORWARD -j WAVE-CONN-FWD
    "$save" -w 10 -F WAVE-CONN-FWD
    "$save" -w 10 -X WAVE-CONN-FWD
  done
  printf '  WAVE_NETFILTER=%s: iptables-legacy, the drop is in for both families\n' "$mode"
done
