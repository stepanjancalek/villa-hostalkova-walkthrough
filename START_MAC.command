#!/bin/bash
# Double-click on macOS: starts a tiny local web server and opens the 3D walkthrough in your browser.
cd "$(dirname "$0")"
(sleep 1.5; open "http://localhost:8765/") &
python3 -m http.server 8765
