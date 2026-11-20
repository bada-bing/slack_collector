#!/bin/bash
# Start the collector's own Chrome, or say that it is already up.
#
#   bun run browser
#
# It listens on the port SLACK_CDP names, 9225, not 9222: the daily Chrome
# squats 127.0.0.1:9222 and listens there without serving — Chrome 136+ refuses
# the endpoint on the default profile — so a second instance on 9222 is only
# reachable over [::1], which is ambiguous. A dedicated port removes the question.
# 9223 is not free either: the Chrome of topic_overview listens there, with a
# profile that holds no login.
#
# The profile holds the workspace's login, and must never be deleted: a sweep
# that clears ~/.cache takes it with it.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source .env
PORT="${SLACK_CDP##*:}"
PROFILE="$HOME/.cache/chrome-devtools-mcp/chrome-profile"
FEED="https://app.slack.com/client/$SLACK_TEAM/activity-inbox"

if curl -s --max-time 2 "$SLACK_CDP/json/version" >/dev/null 2>&1; then
  echo "already up on $PORT"
  curl -s "$SLACK_CDP/json" | python3 -c "import sys,json;[print(' ',p.get('title','')[:60],'|',p.get('url','')[:70]) for p in json.load(sys.stdin) if p['type']=='page']"
  exit 0
fi

# -g starts it behind whatever is in front, and the three flags keep a window
# nobody is looking at drawing: Chrome otherwise holds back a page in a covered
# window, and Slack then loads no more of the feed as it is scrolled. Together
# they let a sweep run without the browser ever coming to the front.
open -gna "Google Chrome" --args --remote-debugging-port="$PORT" --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling "$FEED"
for _ in $(seq 1 15); do
  if curl -s --max-time 2 "$SLACK_CDP/json/version" >/dev/null 2>&1; then echo "up on $PORT"; exit 0; fi
  sleep 1   # a failing curl returns at once, so without this the 15 tries take no time at all
done
echo "failed to come up on $PORT" >&2; exit 1
