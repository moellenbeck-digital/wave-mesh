# The image of deploy/synology, made to behave like the NAS in one respect: the
# nftables flavour of iptables is gone, so `auto` has to take iptables-legacy.
# (There is no `nft` in the image to begin with.) The kernel is the Docker host's.
ARG IMAGE
FROM ${IMAGE}
RUN rm /usr/sbin/xtables-nft-multi && ! command -v nft
# `wg`, for the one thing the test does that no wave client would: route a
# foreign address into the tunnel.
RUN apt-get update \
  && apt-get install -y --no-install-recommends wireguard-tools \
  && rm -rf /var/lib/apt/lists/*
