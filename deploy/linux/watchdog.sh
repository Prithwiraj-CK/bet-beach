#!/bin/sh
# Every five minutes: if the game is meant to be open (sign-in is set up) but its web page does not answer
# twice in a row, restart it. The supervisor already restarts single parts; this catches a hung whole.
settings=/opt/sol-resort/settings.env
filled() { grep -Eq "^$1=.+" "$settings"; }
filled PRIVY_APP_ID && filled PRIVY_APP_SECRET || exit 0
up() { curl -fsS -o /dev/null --max-time 10 http://127.0.0.1:8080/; }
up && exit 0
sleep 30
up && exit 0
logger -t sol-resort-watchdog "web page not answering; restarting sol-resort"
systemctl restart sol-resort
