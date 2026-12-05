#!/usr/bin/env bash
# Compiles fbcp (https://github.com/tasanakorn/rpi-fbcp) from source inside
# the image chroot and installs the binary to /usr/local/bin/pitchtribe-fbcp.
#
# Called by image/build.sh when PITCHTRIBE_DISPLAY=pitft28 (or pitft35). fbcp
# runs as pitchtribe-fbcp.service on the card: it copies the HDMI framebuffer
# (fb0, cage renders here at 320x240) to the SPI TFT framebuffer (fb1).
#
# This script runs inside the chroot (no host paths are reachable from here).
set -euo pipefail

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

TMPDIR="${TMPDIR:-/tmp}"
SRC="$TMPDIR/fbcp-src"

log "Installing fbcp build dependencies"
apt-get install -y -q cmake build-essential git

log "Cloning tasanakorn/rpi-fbcp"
rm -rf "$SRC"
git clone --depth=1 https://github.com/tasanakorn/rpi-fbcp.git "$SRC"

log "Building fbcp"
mkdir -p "$SRC/build"
cmake -S "$SRC" -B "$SRC/build" -DCMAKE_BUILD_TYPE=Release
make -C "$SRC/build" -j"$(nproc)"

log "Installing fbcp"
install -m 0755 "$SRC/build/fbcp" /usr/local/bin/pitchtribe-fbcp

log "Cleaning up fbcp build artifacts"
rm -rf "$SRC"
# Remove build deps only on image builds to keep the card lean.
apt-get remove -y cmake build-essential git
apt-get autoremove -y
apt-get clean

log "fbcp installed at /usr/local/bin/pitchtribe-fbcp"
