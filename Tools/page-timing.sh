#!/bin/bash
# Prints the DEBUG time-to-content records the app wrote on one simulator (Caches/page-timing.jsonl, written by
# WebPageViewController when a page's skeleton goes; Sources/Support/PageTiming.swift). One line per page: kind,
# placement, then ms since the page controller was created: provisional, commit, DOMContentLoaded, first contentful
# paint, readiness first true, `ready` received, skeleton gone; `appear` is when the page first came on screen (a
# pre-loaded tab root can be revealed before it), `fallback` whether only the readiness fallback timer made it ready.
# Page kinds and milliseconds only. Does not install, uninstall or launch anything.
# Usage: Tools/page-timing.sh <simulator-udid> [--clear]
set -u
UDID="${1:?usage: Tools/page-timing.sh <simulator-udid> [--clear]}"
DATA=$(xcrun simctl get_app_container "$UDID" com.local.following data) || exit 1
FILE="$DATA/Library/Caches/page-timing.jsonl"
if [ "${2:-}" = "--clear" ]; then rm -f "$FILE"; echo "cleared"; exit 0; fi
[ -f "$FILE" ] || { echo "no page timing yet (Debug build, open some pages first)" >&2; exit 1; }
node -e '
const lines=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean);
const pad=(v,n)=>String(v==null?"-":v).padStart(n);
console.log("kind".padEnd(10)+"placement".padEnd(15)+["prov","commit","dcl","fcp","ready1","readyMsg","revealed","appear"].map(h=>pad(h,9)).join("")+"  fallback");
for(const line of lines){const r=JSON.parse(line),n=r.native||{},p=r.page||{};
 console.log(String(r.kind).padEnd(10)+String(r.placement).padEnd(15)+[n.provisional,n.commit,p.domContentLoaded,p.fcp,p.firstTrue,n.readyMessage,n.revealed,n.appear].map(v=>pad(v,9)).join("")+"  "+(p.fallback?"yes":"no"));}
' "$FILE"
