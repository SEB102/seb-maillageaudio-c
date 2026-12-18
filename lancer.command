#!/bin/bash
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
(sleep 1; open "http://localhost:8820/index.html") &
python3 -m http.server 8820
