# Stability tests

Each script starts its own local server from the repo folder given as the argument, on its own port, and prints `ALL OK` or the failures.

```
node tools/stability-tests/kv.js .     # KV accepts only room keys + the tiny connection test; per-room size budget
node tools/stability-tests/smtp.js .   # a dead or resetting mail server does not crash the process
node tools/stability-tests/l1.js .     # logged-out booking pages show the Google button
node tools/stability-tests/f1.js .     # a blind that is all-in from posting gets no decision
node tools/stability-tests/f2.js .     # PKO bounty is paid once, after the hand, never from a player still in it
```
