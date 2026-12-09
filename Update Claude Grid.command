#!/bin/bash
# Double-click in Finder to update Claude Grid on this Mac.
cd "$(dirname "$0")" && ./update.sh
echo; read -n 1 -s -r -p "Press any key to close this window."
