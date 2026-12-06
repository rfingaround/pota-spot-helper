# Test rigs

Two things that stand in for hardware so the bridge can be exercised without it.
Neither is a product; both exist so a claim can be checked instead of asserted.

| | Stands in for | Run |
|---|---|---|
| `receiver.py` | an external **logger** — N1MM, Log4OM, AC Log | manually, while clicking Log |
| `fakectl.py` + `test-xit.py` | a **rig** behind `rigctld` | automatically |

---

# A stand-in logger, for testing

`receiver.py` pretends to be an external logger so QSO logging can be exercised
without installing N1MM, Log4OM or AC Log.

**It is not a logger.** It stores nothing, validates nothing, and forgets
everything when it exits. Its only job is to show you what the bridge sent.

## Why it exists

None of the three formats can be tested without something on the other end, and
nobody involved in this project runs any of the three programs. The receiver
stands in for all of them: it listens on the port the real logger would, parses
what arrives, and prints it readably.

**What it proves:** the bridge sends the right shape — right transport, right
fields, right values, and a POTA reference where the logger expects one.

**What it does not prove:** that a real logger accepts it. Only the real logger
does that. Treat "it appeared in the receiver" as necessary, not sufficient.

## Running it

```sh
./receiver.py --target n1mm      # UDP 12060, XML <contactinfo>
./receiver.py --target log4om    # UDP 2239,  one ADIF record
./receiver.py --target aclog     # TCP 1100,  N3FJP <CMD> envelopes
```

Then point the bridge at it and click **Log** on a spot:

```sh
pota-bridge -log-target n1mm -log-addr 127.0.0.1:12060
```

Each QSO is printed as it arrives, with the fields it carried.

| Flag | Does |
|---|---|
| `--target` | which logger to pretend to be. Sets the transport and default port |
| `--port` | override the default port, e.g. `--port 12061` to leave a real logger's port free |
| `--raw` | also dump the raw bytes, for when the parse fails |
| `--no-colour` | plain output, for piping to a file |

**Run it in its own terminal.** It is a foreground process and prints as QSOs
arrive; backgrounding it hides the output, which is the entire point of it.

## What it checks for you

It flags the two mistakes most likely to pass unnoticed:

- **A POTA reference in the wrong field.** Each logger wants it somewhere
  different — N1MM and AC Log have no field for it so it goes in the comment;
  ADIF has `SIG`/`SIG_INFO`. The receiver looks for `US-1234`-shaped text and says
  which field it found it in, or warns if there is none.
- **An unparseable payload.** It prints the bytes rather than a traceback, so a
  malformed packet is visible instead of fatal.

## Ports

| Target | Default | Notes |
|---|---|---|
| n1mm | 12060 UDP | N1MM's documented broadcast port |
| log4om | 2239 UDP | **operator-set in Log4OM** — there is no agreed default, so this is a convention, not a fact |
| aclog | 1100 TCP | N3FJP's documented default |

If a real logger is already running, give the receiver a different port with
`--port` and point the bridge at that instead.

---

# A stand-in rig, for testing CW XIT

`fakectl.py` is a fake `rigctld` — a few hundred lines that answer the handful of
commands the bridge uses, and remember the rig state they leave behind. `test-xit.py`
runs the **shipped** bridge against it and checks the commands that come out.

```sh
cd ../go && go build -o ../test/pota-bridge-test .
cd ../test && ./test-xit.py

BRIDGE=../pota-bridge.py ./test-xit.py    # against the reference bridge too
```

It starts both processes on its own ports (bridge 8730, fake rigctld 4599), writes
its scratch files beside itself, and cleans up on exit. Nothing here touches a
radio, and nothing here needs one.

**What it proves:** the rule is implemented — the offset is applied on a tune that
lands in CW, switched off on any other mode, and decided from the mode the *rig*
reports rather than the one requested. That last one is the case a request-only
implementation would get wrong, and it is why the frequency-only tests exist.

**What it does not prove:** that the FTDX-10 accepts any of it. `fakectl.py`
answers the way Hamlib 4.7's FTDX-10 backend is written to (`Z` → `RC;` `RU;`/`RD;`,
`U XIT` → `XT1;`/`XT0;`), which is documentation read carefully, not a radio
answering.

**That gap is now closed for the FTDX-10** — see the "Verified on the FTDX-10"
section of the README. The real rig was driven on 2026-12-06: the offset applies,
clears, and reads back. What the fake is still for:

- **Regression.** The real rig is one machine with one radio attached. These
  checks run anywhere, in a second, on every change.
- **The paths a real rig will not show you on demand.** An out-of-range offset, a
  rig that cannot be read back, the AC Log route — all awkward or impossible to
  stage on hardware.
- **A different rig's behaviour.** Every claim here is about an FTDX-10. `fakectl.py`
  can be told to answer differently, which is the only way to test what happens
  when some other radio disagrees with what we expect.

**A note on why the fake exists at all:** the same reason `receiver.py` does. The
real thing was not available when the code was written — the radio was off — and
"untested" is a worse answer than "tested against everything except the radio",
provided it is said plainly which is which.
