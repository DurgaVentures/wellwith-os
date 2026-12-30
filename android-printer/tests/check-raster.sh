#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
javac -d "$out" app/src/main/java/in/wellwithkarnataka/printer/ReceiptRaster.java tests/ReceiptRasterTest.java
java -cp "$out" in.wellwithkarnataka.printer.ReceiptRasterTest
