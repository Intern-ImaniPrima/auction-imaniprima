#!/bin/sh
set -eu
npm install --global npm@11.21.2 --no-audit --no-fund
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
