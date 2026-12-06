package main

// loggers.go — outbound QSO logging to external loggers.
//
// WHY THIS IS IN THE BRIDGE
//
// A browser extension cannot send UDP, and several of these loggers are
// UDP-only. The bridge is already local, already running, and already the thing
// that talks to software outside the browser — so it is the right place.
//
// THERE IS NO SINGLE "INBOUND LOG" PROTOCOL
//
// Loggers implement different ones, and they diverge at the transport level, not
// just in field names:
//
//   N1MM           UDP 12060 (or TCP)  XML <contactinfo>
//   Log4OM 2       UDP inbound         ADIF_MESSAGE
//   DXKeeper       TCP 52001           text "externallog" command
//   AC Log         TCP                 API
//   HRD Logbook    UDP                 WSJT-X QSO forwarding
//
// So this is a small family of adapters, not one feature. Two are implemented
// here — the two most commonly targeted. Adding another means implementing
// logAdapter and registering it; nothing else changes.
//
// WHAT IS AND IS NOT VERIFIED
//
// These were built against the documented and reverse-engineered formats, and
// verified with a UDP listener that the packets are well-formed and carry the
// right fields. **They have NOT been verified against a real logger** — nobody
// involved runs one. Treat "it lands in the log" as untested until someone with
// the actual program confirms it.

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// The shape of a QSO, independent of any logger's dialect
// ---------------------------------------------------------------------------

// QSO is one contact. Deliberately small: only the fields a spot list can
// actually supply, plus what the operator fills in.
type QSO struct {
	Callsign string // the station worked
	MyCall   string // the operator's own call — required
	Operator string // defaults to MyCall
	Band     string // "40M"
	FreqHz   int64  // spot frequency, Hz
	Mode     string // ADIF-ish: CW, SSB, FT8, …
	RSTSent  string
	RSTRcvd  string
	TXPower  string // free text, e.g. "5", "100", "5W" — the operator's wording
	ParkRef  string // POTA reference, e.g. US-6888
	ParkName string
	Comment  string
	When     time.Time
}

// adifMode maps a mode token to an ADIF mode.
//
// ADIF 3.x DEPRECATED `SSB` in favour of `USB` and `LSB`, so those are passed
// through rather than collapsed. Getting this wrong is quiet: the QSO logs with
// the wrong mode rather than erroring.
func adifMode(m string) string {
	switch strings.ToUpper(strings.TrimSpace(m)) {
	case "PKTUSB", "PKTLSB", "DATA", "DATA-USB", "DATA-LSB":
		return "FT8" // a bare data token; the caller should send the real mode
	case "PHONE":
		return "SSB"
	case "":
		return "SSB"
	default:
		return strings.ToUpper(strings.TrimSpace(m))
	}
}

// n1mmMode maps a mode token to what N1MM expects.
//
// Different from ADIF: N1MM's canonical phone mode is `SSB`, and it has no use
// for the USB/LSB distinction. Two loggers, two vocabularies — which is the
// whole reason the adapters are separate.
func n1mmMode(m string) string {
	switch strings.ToUpper(strings.TrimSpace(m)) {
	case "USB", "LSB", "PHONE", "":
		return "SSB"
	case "PKTUSB", "PKTLSB", "DATA", "DATA-USB", "DATA-LSB":
		return "FT8"
	case "CWR":
		return "CW"
	case "RTTYR":
		return "RTTY"
	default:
		return strings.ToUpper(strings.TrimSpace(m))
	}
}

// adifBand converts "40M" to ADIF's "40m".
func adifBand(b string) string {
	return strings.ToLower(strings.TrimSpace(b))
}

// ---------------------------------------------------------------------------
// The adapter interface
// ---------------------------------------------------------------------------

type logAdapter interface {
	// Name is what the operator types in -log-target.
	Name() string
	// Describe is a one-line summary for /health and the startup banner.
	Describe() string
	// DefaultAddr is used when -log-addr is omitted. Empty means it is required.
	DefaultAddr() string
	// Send transmits one QSO. addr is host:port.
	Send(addr string, q QSO) error
}

var adapters = map[string]logAdapter{}

func registerAdapter(a logAdapter) { adapters[a.Name()] = a }

func init() {
	registerAdapter(n1mmAdapter{})
	registerAdapter(log4omAdapter{})
	registerAdapter(aclogAdapter{})
}

// adapterNames lists the registered targets, for error messages.
func adapterNames() string {
	names := make([]string, 0, len(adapters))
	for n := range adapters {
		names = append(names, n)
	}
	// stable order for messages
	for i := 0; i < len(names); i++ {
		for j := i + 1; j < len(names); j++ {
			if names[j] < names[i] {
				names[i], names[j] = names[j], names[i]
			}
		}
	}
	return strings.Join(names, ", ")
}

// sendUDP is the shared transport for the UDP adapters.
func sendUDP(addr string, payload []byte) error {
	conn, err := net.Dial("udp", addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
	_, err = conn.Write(payload)
	return err
}

// ---------------------------------------------------------------------------
// N1MM — UDP, XML <contactinfo>
// ---------------------------------------------------------------------------
//
// The de-facto standard: not1mm implements it, and the same packet shape is
// understood by several other loggers. Default port 12060.
//
// Field names are case-sensitive and N1MM ignores what it does not know, so the
// set below is the subset that matters rather than the full ~48.

type n1mmAdapter struct{}

func (n1mmAdapter) Name() string { return "n1mm" }

// DefaultAddr is N1MM's documented default broadcast port.
func (n1mmAdapter) DefaultAddr() string { return "127.0.0.1:12060" }
func (n1mmAdapter) Describe() string {
	return "N1MM-format UDP XML <contactinfo> (port 12060)"
}

// xmlEscape escapes the five XML entities. Written out rather than pulling in
// encoding/xml, because the packet is hand-built to keep field order readable
// and a marshaller would reorder or rename things.
func xmlEscape(s string) string {
	r := strings.NewReplacer(
		"&", "&amp;",
		"<", "&lt;",
		">", "&gt;",
		"\"", "&quot;",
		"'", "&apos;",
	)
	return r.Replace(s)
}

// guid32 returns 32 hex characters. N1MM requires a valid 32-hex contact ID and
// raises an InvalidCastException on anything else.
func guid32() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// Fall back to a time-derived value rather than returning empty, which
		// N1MM would reject.
		return fmt.Sprintf("%032x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func (n1mmAdapter) Send(addr string, q QSO) error {
	host, err := os.Hostname()
	if err != nil {
		host = ""
	}
	// N1MM timestamps are local time, format YYYY-MM-DD HH:MM:SS.
	ts := q.When.Format("2006-01-02 15:04:05")

	freqKhz := ""
	if q.FreqHz > 0 {
		freqKhz = fmt.Sprintf("%.1f", float64(q.FreqHz)/1000.0)
	}

	fields := [][2]string{
		{"app", "POTASPOTHELPER"},
		{"contestname", "POTA"},
		{"contestnr", "1"},
		{"timestamp", ts},
		{"mycall", q.MyCall},
		{"operator", firstNonEmpty(q.Operator, q.MyCall)},
		{"band", strings.ToUpper(adifBand(q.Band))},
		{"rxfreq", freqKhz},
		{"txfreq", freqKhz},
		{"mode", n1mmMode(q.Mode)},
		{"call", q.Callsign},
		{"snt", firstNonEmpty(q.RSTSent, "59")},
		{"rcv", firstNonEmpty(q.RSTRcvd, "59")},
		// N1MM's field is "power", NOT "txpwr" — confirmed against not1mm's
		// contact_info dict, which is the N1MM format in a form that can be read.
		{"power", q.TXPower},
		{"comment", n1mmComment(q)},
		{"StationName", host},
		{"NetBiosName", host},
		{"IsOriginal", "1"},
		{"ID", guid32()},
	}

	var b bytes.Buffer
	b.WriteString("<contactinfo>")
	for _, f := range fields {
		fmt.Fprintf(&b, "<%s>%s</%s>", f[0], xmlEscape(f[1]), f[0])
	}
	b.WriteString("</contactinfo>")

	return sendUDP(addr, b.Bytes())
}

// n1mmComment folds the POTA reference in, since N1MM has no POTA field. Many
// loggers parse the reference out of the comment, so the format matters:
// "US-6888 Butner-Falls of the Neuse State Game Land".
func n1mmComment(q QSO) string {
	parts := []string{}
	if q.ParkRef != "" {
		ref := q.ParkRef
		if q.ParkName != "" {
			ref += " " + q.ParkName
		}
		parts = append(parts, ref)
	}
	if q.Comment != "" {
		parts = append(parts, q.Comment)
	}
	return strings.Join(parts, " — ")
}

// ---------------------------------------------------------------------------
// Log4OM 2 — UDP inbound, ADIF_MESSAGE
// ---------------------------------------------------------------------------
//
// Log4OM's "Software integration → Connections → UDP inbound" with Service Type
// ADIF_MESSAGE takes a single ADIF record over UDP. There is no fixed default
// port — the operator sets it — so -log-addr is required for this target.
//
// ADIF over UDP is not a standard envelope, it is literally the ADIF record:
// fields in <TAG:len>value form, terminated by <EOR>.

type log4omAdapter struct{}

func (log4omAdapter) Name() string { return "log4om" }

// DefaultAddr is empty: Log4OM's inbound port is operator-set, with no agreed
// default. Guessing one would silently send packets nowhere.
func (log4omAdapter) DefaultAddr() string { return "" }
func (log4omAdapter) Describe() string {
	return "Log4OM UDP inbound, ADIF_MESSAGE (operator-set port)"
}

func (log4omAdapter) Send(addr string, q QSO) error {
	var b bytes.Buffer

	adif := func(tag, value string) {
		if value == "" {
			return
		}
		// ADIF lengths are in BYTES, not characters — a park name with an
		// accent would otherwise produce a record the logger truncates.
		fmt.Fprintf(&b, "<%s:%d>%s", tag, len([]byte(value)), value)
	}

	adif("CALL", strings.ToUpper(q.Callsign))
	adif("STATION_CALLSIGN", strings.ToUpper(q.MyCall))
	adif("OPERATOR", strings.ToUpper(firstNonEmpty(q.Operator, q.MyCall)))
	adif("QSO_DATE", q.When.UTC().Format("20060102"))
	adif("TIME_ON", q.When.UTC().Format("1504"))
	adif("BAND", adifBand(q.Band))
	if q.FreqHz > 0 {
		// ADIF FREQ is MHz with at least one decimal place.
		adif("FREQ", fmt.Sprintf("%.5f", float64(q.FreqHz)/1e6))
	}
	adif("MODE", adifMode(q.Mode))
	adif("RST_SENT", firstNonEmpty(q.RSTSent, "59"))
	adif("RST_RCVD", firstNonEmpty(q.RSTRcvd, "59"))
	// ADIF's power tag is TX_PWR. Note this is a DIFFERENT name from N1MM's
	// "power" — which is why the adapters keep their own field maps rather than
	// sharing one.
	adif("TX_PWR", q.TXPower)
	// SIG/SIG_INFO is how ADIF carries a program reference; POTA uses SIG=POTA.
	if q.ParkRef != "" {
		adif("SIG", "POTA")
		adif("SIG_INFO", q.ParkRef)
	}
	comment := strings.TrimSpace(strings.Join([]string{q.ParkName, q.Comment}, " "))
	adif("COMMENT", comment)

	b.WriteString("<EOR>")
	return sendUDP(addr, b.Bytes())
}

// ---------------------------------------------------------------------------

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// sendQSO dispatches to the configured adapter.
func sendQSO(target, addr string, q QSO) error {
	a, ok := adapters[target]
	if !ok {
		return fmt.Errorf("unknown log target %q (have: %s)", target, adapterNames())
	}
	if addr == "" {
		addr = a.DefaultAddr()
	}
	if addr == "" {
		return fmt.Errorf(
			"log target %q has no default port — set -log-addr host:port", target)
	}
	// The AC Log adapter also serves rig control, and both need the same
	// address, so it is recorded rather than passed around.
	if target == "aclog" && cfg.aclogAddr == "" {
		cfg.aclogAddr = addr
	}
	if q.MyCall == "" {
		return fmt.Errorf("mycall is required — set your callsign in the extension's settings")
	}
	if q.Callsign == "" {
		return fmt.Errorf("no callsign to log")
	}
	return a.Send(addr, q)
}
