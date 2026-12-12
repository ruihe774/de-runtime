#!/bin/sh
# Prepare the adapted /dev/disk/by-id-like layout for the 27559 repro.
set -eu
cd "$(dirname "$0")"
rm -rf watched outside.txt .cache
mkdir -p watched
printf 'outside target\n' > outside.txt
ln -s ../outside.txt 'watched/.#usb-part6674a6196a4144492'
