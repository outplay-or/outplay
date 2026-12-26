#!/bin/bash
# OUTPLAY quality gate: every merge to main must pass this. Usage: bash tools/gate/run.sh
# Each test starts its own server on its own port with temporary data. Never point a test at the live site.
cd "$(dirname "$0")/../.." || exit 1
FAIL=0
step(){ local name="$1"; shift; local out; out=$("$@" 2>&1); local rc=$?; local last; last=$(echo "$out" | tail -1)
  if [ $rc -eq 0 ]; then echo "PASS  $name  ($last)"; else echo "FAIL  $name"; echo "$out" | grep -E "FAIL|ERR|Error" | head -8 | sed 's/^/      /'; FAIL=1; fi; }
step "syntax" bash -c 'node -c server.js && node -c booking.js && node -c mailq.js && node -c admin-crm.js && node -c topics.js && node -c lab.js && node --check src/pro.js'
step "build is up to date" bash -c 'node tools/build-index.js >/dev/null && git diff --quiet -- index.html lab.html content/'
step "Hebrew poker wording" node tools/lang-check.js
step "every table has a source" node tools/sources.js
step "older iPhones can read the page code" node tools/older-phones.js
step "answers stand in the order of a table" node tools/answer-order.js
for t in kv smtp l1 f1 f2; do step "stability: $t" timeout 300 node tools/stability-tests/$t.js; done
step "regression: blinds, cards, TDA, all-in, long bot runs" timeout 600 node tools/gate/regress.js . 8071
step "live coach: seat names, push/fold, calls vs all-in, amounts" timeout 900 node tools/gate/coach.js .
step "coach benchmark: trash hands vs opens 20-40BB (sourced) + limp, flat and postflop spots" timeout 900 node tools/gate/coach.js . tools/gate/bench-spots.json 8074
step "bots: first in at 20-40BB, the SB after its limp, calls vs all-in (sourced, 2 bot levels)" timeout 300 node tools/gate/bots.js . 8260
step "hand analyzer: GG hands and the PokerStars layout rebuilt on the table and graded, the deeper report counted exactly, nothing sent or saved" timeout 180 node tools/gate/hh.js . 8264
step "hand analyzer, ClubGG: the PokerCraft file, the trackers' layout, Hebrew text, zip files, the old importer" timeout 180 node tools/gate/hhclub.js . 8276
step "bots game history: a summary per game (numbers only, bots open), progress in the review, the admin student card" timeout 240 node tools/gate/botgames.js . 8268
step "site to platform: quiz, signup, student card, coach name" timeout 120 node tools/gate/site.js .
step "funnel: quiz, Google sign-in, payment, booking, mails" timeout 120 node tools/gate/funnel.js .
step "live room through a restart and a deploy (old and new server side by side)" timeout 300 node tools/gate/restart.js .
step "practice lab: daily drill, league, coach view, server locking, page" timeout 240 node tools/gate/lab.js .
step "practice lab drills: a possible table in every question (stacks, bets, pot, cards), the best answer on the buttons, whole texts" timeout 120 node tools/gate/drills.js . 8288
step "practice library: every exercise at every level, the hands screen and the table exercises: words in the order of reading, whole texts, no source names, the best answer on the buttons" timeout 120 node tools/gate/library.js . 8302
step "topic homework: who opens which topic, answers graded on the server, homework after a session at each student's level, cancel, hidden topic, the topic in /s/, the mail and booking, kept through a restart, pages on desktop and phone, BB defence with an ante" timeout 300 node tools/gate/topics.js . 8217 "$(mktemp -d)"
step "top players in the advanced level: sessions with the top card or the gift, cancel, waitlist, payment, lists, mails, the advanced questions in the topics; the account level follows the quiz" timeout 120 node tools/gate/toplevel.js . 8300
step "live table traffic: requests per second, clocks on the players' screens" timeout 200 node tools/gate/traffic.js . 4 1
step "punch-card validity: expiry by pack, first-to-expire used, notice, expiry" timeout 120 node tools/gate/cards.js .
step "access: trial and card days open the bots and the report, group gift, admin settings, log, student card, prices" timeout 180 node tools/gate/access.js .
step "data safety: failed Upstash reads never start empty or save over the data" timeout 200 node tools/gate/upstash.js . 8193
step "end of session: summaries, page, mail with the key hands, mail status, retry, mail kept through a restart" timeout 240 node tools/gate/summary.js . 8201
step "summary hands: most useful first, the coach swaps a hand, the mail waits for it, videos pause on a hidden tab and resume, sample mail, the student home lists past sessions and fresh videos; the mail with everything inside: the hand pictures (made in the page, decoded back), the videos attached, the homework written in" timeout 300 node tools/gate/sumfix.js . 8211
step "mail through SMTP, as the live site sends it: the hand pictures inside the mail and the videos attached, byte for byte; the admin's test mail" timeout 120 node tools/gate/smtpmime.js . 8085 2527
step "mails that could not leave: kept through a restart, sent once when the mail works again, a late notice and a refused address, the coach's own send with everything inside, the admin's view and button" timeout 240 node tools/gate/mailback.js . 8231 2531
step "table video: off without keys, a token only for someone in the room" timeout 90 node tools/gate/video.js .
step "coach room, the buttons on the top line: the eye (every live hand for the coach alone, closed during a recording), the star, all inside the screen on six sizes; practice: the seat in turn plays at once, no window in between, also after a refresh" timeout 120 node tools/gate/eye.js . 8290
step "a whole coached session by real clicks: the calendar, booking with the card, the room, hands, the coach's buttons, a refresh in the middle of a hand, the end, the summary mail that waits for its videos, the student's home" timeout 240 node tools/gate/session.js . 8297
step "connections in a coached session: the coach's or a student's net stops and comes back, the room is closed or opened again, a page from an older version" timeout 120 node tools/gate/links.js . 8296
step "the table on phones, 2-9 players: the board, the pot, the result and your cards never covered, also in the replay; the number of players and the average stack right through all-ins" timeout 180 node tools/gate/board.js . 8298
step "error log, daily backup and status page; admin stays signed in" timeout 90 node tools/gate/errlog.js . 8248 "$(mktemp -d)/errlog.png"
step "admin center from the owner's coach login: only his username, checked on the server, nothing for other coaches" timeout 90 node tools/gate/owner.js . 8283
step "sign-in page drawn in its final look, branded 404 for unknown addresses" timeout 90 node tools/gate/signin.js . "$(mktemp -d)/signin.png"
if [ -d ../outplay-hands ]; then step "hands data store" node tools/hands/ingest.js ../outplay-hands "$(mktemp -d)/s.json"; fi
[ $FAIL -eq 0 ] && echo "GATE PASSED" || { echo "GATE FAILED"; exit 1; }
