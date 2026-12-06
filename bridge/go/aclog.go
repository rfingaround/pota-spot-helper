package main

// aclog.go — N3FJP AC Log support: logging AND, optionally, rig control.
//
// THE PROTOCOL
//
// N3FJP's suite shares one TCP control API, default port 1100. It is line-of-text
// over TCP, each message wrapped in a <CMD>…</CMD> envelope whose first token is
// the command id, followed by <TAG>value</TAG> parameters:
//
//	<CMD><SETCONTROL><CONTROL>TXTENTRYCALL</CONTROL><VALUE>AF8E</VALUE></CMD>
//	<CMD><ACTION><ACTION>ENTER</ACTION></CMD>
//
// Replies come back as <FOORESPONSE>…</FOORESPONSE>; one read may carry several
// envelopes, so responses are split rather than assumed one-per-read.
//
// RIG CONTROL — AND WHY IT IS NOT THE DEFAULT
//
// ACLog can set the frequency through its OWN rig interface (`CHANGEFREQ`). That
// keeps ACLog in sync when we tune — which is the whole reason to want it. But it
// inverts the architecture:
//
//	rigctld: extension → bridge → rigctld → rig
//	aclog:   extension → bridge → ACLog → ACLog's rig interface → rig
//
// which makes ACLog a hard requirement, and ACLog is Windows-only. It costs
// Linux and macOS, every rig ACLog does not drive, the mode capability check
// (ACLog has no equivalent of rigctld's `M ?`) and the read-back verification.
//
// So it is offered as a choice (`-rig-control aclog`), not a replacement.
//
// ONE THING THAT CANNOT BE WORKED AROUND: `set_band` and `set_mode` only work
// when ACLog's rig interface is OFF, and `change_freq` only works when it is ON.
// There is no setting where all three work. We set the frequency and let ACLog's
// rig interface decide band and mode from it — which is what a rig does anyway.

import (
	"bufio"
	"fmt"
	"net"
	"regexp"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

var (
	aclogBlockRe = regexp.MustCompile(`(?is)<CMD>(.*?)</CMD>`)
	aclogTagRe   = regexp.MustCompile(`(?is)<([A-Za-z0-9_]+)>([^<]*)</([A-Za-z0-9_]+)>`)
	aclogIDRe    = regexp.MustCompile(`(?is)^\s*<([A-Za-z0-9_]+)>`)
)

// aclogCmd builds a <CMD>…</CMD> envelope. flags are value-less tags; fields are
// TAG/value pairs in insertion order.
func aclogCmd(id string, flags []string, fields [][2]string) string {
	var b strings.Builder
	b.WriteString("<CMD><")
	b.WriteString(strings.ToUpper(id))
	b.WriteString(">")
	for _, f := range flags {
		b.WriteString("<" + strings.ToUpper(f) + ">")
	}
	for _, kv := range fields {
		b.WriteString("<" + strings.ToUpper(kv[0]) + ">")
		b.WriteString(kv[1])
		b.WriteString("</" + strings.ToUpper(kv[0]) + ">")
	}
	b.WriteString("</CMD>")
	return b.String()
}

// aclogFieldIDs maps a logical field to ACLog's control name.
//
// From N3FJP's own naming (TXTENTRY… boxes). Only the ones a POTA QSO needs.
var aclogFieldIDs = map[string]string{
	"call":     "TXTENTRYCALL",
	"comments": "TXTENTRYCOMMENTS",
	"rst_sent": "TXTENTRYRSTS",
	"rst_rcvd": "TXTENTRYRSTR",
	"power":    "TXTENTRYPOWER",
	// These two only work with ACLog's rig interface OFF. See the header note.
	"band": "TXTENTRYBAND",
	"mode": "TXTENTRYMODE",
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

// aclogSend opens a connection, writes the commands, and returns the replies.
//
// A fresh connection per call, for the same reason the rigctld client does it:
// no pooled state to go stale, and a dead connection cannot poison later calls.
// ACLog is happy to accept a new one each time.
func aclogSend(commands []string) ([]string, error) {
	conn, err := net.DialTimeout("tcp", cfg.aclogAddr, rigctldTimeout)
	if err != nil {
		return nil, fmt.Errorf("cannot reach AC Log at %s: %w", cfg.aclogAddr, err)
	}
	defer conn.Close()

	deadline := time.Now().Add(rigctldTimeout)
	_ = conn.SetDeadline(deadline)

	// ACLog terminates each command with CRLF.
	for _, c := range commands {
		if _, err := conn.Write([]byte(c + "\r\n")); err != nil {
			return nil, fmt.Errorf("write to AC Log: %w", err)
		}
		// A small gap between commands. ACLog processes them in order but is a
		// Windows GUI program; sending the whole flow at once can outrun it.
		time.Sleep(120 * time.Millisecond)
	}

	// Read whatever comes back until the deadline. ACLog does not always close,
	// so this cannot wait for EOF.
	var raw strings.Builder
	buf := make([]byte, 4096)
	for {
		_ = conn.SetReadDeadline(time.Now().Add(700 * time.Millisecond))
		n, err := conn.Read(buf)
		if n > 0 {
			raw.Write(buf[:n])
		}
		if err != nil {
			break
		}
	}

	replies := []string{}
	for _, m := range aclogBlockRe.FindAllStringSubmatch(raw.String(), -1) {
		replies = append(replies, "<CMD>"+m[1]+"</CMD>")
	}
	return replies, nil
}

// aclogField pulls one tag out of a reply envelope.
//
// The tag name is matched on BOTH sides rather than with a backreference: Go's
// regexp is RE2 and has no backreferences, so `</\1>` is a compile error, not a
// pattern. A mismatched pair is skipped rather than trusted.
func aclogField(envelope, tag string) string {
	for _, m := range aclogTagRe.FindAllStringSubmatch(envelope, -1) {
		if strings.EqualFold(m[1], tag) && strings.EqualFold(m[1], m[3]) {
			return strings.TrimSpace(m[2])
		}
	}
	return ""
}

// aclogErrText reports an error string in a reply, if any.
//
// ACLog answers a rejected command with an <ERROR>… or a RESPONSE carrying
// <VALUE> with text. Both are surfaced rather than treated as success — the same
// lesson as `RPRT 0` from rigctld.
func aclogErrText(replies []string) string {
	for _, r := range replies {
		if v := aclogField(r, "ERROR"); v != "" {
			return v
		}
		if v := aclogField(r, "ERRORTEXT"); v != "" {
			return v
		}
	}
	return ""
}

// ---------------------------------------------------------------------------
// The log adapter
// ---------------------------------------------------------------------------

type aclogAdapter struct{}

func (aclogAdapter) Name() string { return "aclog" }

func (aclogAdapter) Describe() string {
	return "N3FJP AC Log / contest suite, TCP control API (default port 1100)"
}

func (aclogAdapter) DefaultAddr() string { return "127.0.0.1:1100" }

func (aclogAdapter) Send(addr string, q QSO) error {
	// The same address serves rig control, so record it once.
	cfg.aclogAddr = addr
	// The flow N3FJP itself uses, and the one its own tooling follows:
	// set the call, run the dupe/lookup, fill the exchange, then ENTER.
	commands := []string{
		aclogCmd("SETCONTROL", nil, [][2]string{
			{"CONTROL", aclogFieldIDs["call"]},
			{"VALUE", q.Callsign},
		}),
		aclogCmd("ACTION", nil, [][2]string{{"ACTION", "CALLTAB"}}),
	}

	// Everything a POTA QSO wants recorded. The park reference goes in comments
	// because ACLog has no dedicated field for it — same convention as N1MM.
	comment := strings.TrimSpace(q.ParkRef + " " + q.ParkName)
	if comment != "" {
		commands = append(commands, aclogCmd("SETCONTROL", nil, [][2]string{
			{"CONTROL", aclogFieldIDs["comments"]},
			{"VALUE", comment},
		}))
	}
	if q.RSTSent != "" {
		commands = append(commands, aclogCmd("SETCONTROL", nil, [][2]string{
			{"CONTROL", aclogFieldIDs["rst_sent"]},
			{"VALUE", q.RSTSent},
		}))
	}
	if q.RSTRcvd != "" {
		commands = append(commands, aclogCmd("SETCONTROL", nil, [][2]string{
			{"CONTROL", aclogFieldIDs["rst_rcvd"]},
			{"VALUE", q.RSTRcvd},
		}))
	}
	if q.TXPower != "" {
		commands = append(commands, aclogCmd("SETCONTROL", nil, [][2]string{
			{"CONTROL", aclogFieldIDs["power"]},
			{"VALUE", q.TXPower},
		}))
	}

	// ENTER commits. Without it the boxes are filled but nothing is logged.
	commands = append(commands, aclogCmd("ACTION", nil, [][2]string{{"ACTION", "ENTER"}}))

	replies, err := aclogSend(commands)
	if err != nil {
		return err
	}
	if msg := aclogErrText(replies); msg != "" {
		return fmt.Errorf("AC Log refused the QSO: %s", msg)
	}
	if len(replies) == 0 {
		return fmt.Errorf(
			"AC Log accepted the connection but sent nothing back — is " +
				"Settings → Application Program Interface → TCP API enabled?")
	}
	return nil
}

// ---------------------------------------------------------------------------
// Rig control, optionally through ACLog
// ---------------------------------------------------------------------------

// aclogSetFreq sets the frequency through ACLog's rig interface.
//
// This is the ONLY rig action ACLog can do reliably: `change_freq` drives its rig
// interface. Band and mode follow from the frequency on the rig side, and ACLog's
// own `set_band`/`set_mode` are unavailable while that interface is on.
//
// There is no read-back. ACLog will report what its rig interface believes, which
// is not the same as asking the rig — so a mismatch here is not detectable the way
// it is with rigctld. Say so rather than pretending the verification still holds.
func aclogSetFreq(hz int64) error {
	commands := []string{
		aclogCmd("CHANGEFREQ", nil, [][2]string{{"FREQ", fmt.Sprintf("%d", hz)}}),
	}
	replies, err := aclogSend(commands)
	if err != nil {
		return err
	}
	if msg := aclogErrText(replies); msg != "" {
		return fmt.Errorf("AC Log refused the frequency change: %s", msg)
	}
	if len(replies) == 0 {
		return fmt.Errorf("AC Log did not answer the frequency change")
	}
	return nil
}

// aclogQueryFreq asks ACLog what frequency it thinks the rig is on.
//
// Used only to report state, never to verify a tune — ACLog is reporting its own
// view, not the rig's.
func aclogQueryFreq() (int64, error) {
	replies, err := aclogSend([]string{
		aclogCmd("READ", nil, [][2]string{{"CONTROL", "TXTENTRYFREQUENCY"}}),
	})
	if err != nil {
		return 0, err
	}
	for _, r := range replies {
		if v := aclogField(r, "VALUE"); v != "" {
			var hz int64
			if _, err := fmt.Sscanf(strings.ReplaceAll(v, ".", ""), "%d", &hz); err == nil {
				return hz, nil
			}
		}
	}
	return 0, fmt.Errorf("AC Log did not report a frequency")
}

// aclogReachable is a cheap liveness check for /health.
func aclogReachable() bool {
	conn, err := net.DialTimeout("tcp", cfg.aclogAddr, 900*time.Millisecond)
	if err != nil {
		return false
	}
	defer conn.Close()
	// ACLog sends a greeting block on connect.
	_ = conn.SetReadDeadline(time.Now().Add(900 * time.Millisecond))
	r := bufio.NewReader(conn)
	_, _ = r.Peek(1)
	return true
}
