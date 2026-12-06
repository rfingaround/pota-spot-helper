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
