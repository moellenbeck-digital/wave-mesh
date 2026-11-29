#!/bin/zsh
set -e
tour_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
/usr/bin/open -a Safari "$tour_dir/index.html"
