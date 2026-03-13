#!/bin/bash
set -e

# Directory where the script is located
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
BIN_DIR="$PROJECT_ROOT/bin"

mkdir -p "$BIN_DIR"

echo "Downloading and building teslamotors/vehicle-command..."

# Create a temporary directory for building
BUILD_DIR=$(mktemp -d)
cd "$BUILD_DIR"

git clone https://github.com/teslamotors/vehicle-command.git
cd vehicle-command

echo "Compiling tesla-control..."
go build -o "$BIN_DIR/tesla-control" ./cmd/tesla-control

echo "Successfully built and installed tesla-control to $BIN_DIR/tesla-control"
echo "Cleaning up..."
rm -rf "$BUILD_DIR"
