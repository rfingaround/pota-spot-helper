// pota-bridge — HTTP -> rigctld adapter for POTA Spot Helper.
//
// # WHY THIS EXISTS
//
// A browser extension can speak HTTP(S) and WebSocket. rigctld speaks a raw TCP
// line protocol. `fetch("http://127.0.0.1:4532")` sends an HTTP request to
// something expecting "F 7177000\n" — a protocol mismatch that no permission can
// fix. So something on the machine has to translate.
//
// This is that thing, and it is deliberately small: it does NOT link libhamlib.
// rigctld already does the Hamlib work; this is a byte shuffler with an HTTP
// front end.
//
//	go's stdlib only — no dependencies, one static binary, cross-compiles to
//	linux/darwin/windows from any one of them.
//
// USAGE
//
//	pota-bridge                            # 127.0.0.1:8730 -> 127.0.0.1:4532
//	pota-bridge -port 8730 -rigctld 127.0.0.1:4532
//	pota-bridge -dry-run                   # log commands, never write to the rig
//
// ENDPOINTS
//
//	GET  /health   bridge + rigctld + rig power + rig identity
//	GET  /get      current frequency and mode
//	POST /tune     {"hz":7177000,"mode":"LSB"}  -> F then M
//
// # NOTE ON RPRT -20
//
// `RPRT -20` is RIG_EPOWER, "rig not powered on". rigctld latches power state per
// CONNECTION, so a connection opened while the radio was off keeps returning -20
// after it is switched on. This bridge therefore opens a FRESH connection per
// request (never pools), and checks \get_powerstat first, so "radio is off" is
// reported as its own thing rather than dressed up as a bridge failure.
//
// # NOTE ON RPRT 0
//
// `RPRT 0` does not mean the mode changed. An unrecognised mode token returns
// RPRT 0 and the rig silently stays where it was. So every tune reads frequency
// and mode back and compares; a mismatch is reported, not swallowed.
package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	defaultHTTPAddr  = "127.0.0.1:8730"
	defaultRigctld   = "127.0.0.1:4532"
	rigctldTimeout   = 3 * time.Second
	maxRigctldOutput = 400 // lines, for dump_caps
)

// hamlibError names the error codes we care about (rig.h, enum rig_errcode_e).
var hamlibError = map[int]string{
	-1:  "RIG_EINVAL invalid parameter",
	-2:  "RIG_ECONF invalid configuration",
	-5:  "RIG_ETIMEOUT communication timed out",
	-6:  "RIG_EIO IO error",
	-8:  "RIG_EPROTO protocol error",
	-9:  "RIG_ERJCTED command rejected by the rig",
	-11: "RIG_ENAVAIL function not available on this rig",
	-20: "RIG_EPOWER rig not powered on",
}

type config struct {
	httpAddr string
	rigctld  string
	dryRun   bool
	logPath  string

	// QSO logging to an external logger. Empty target means logging is off and
	// the extension hides the button.
	logTarget string
	logAddr   string

	// N3FJP AC Log. Used by the aclog log adapter, and — if rigControl is
	// "aclog" — as the path to the rig instead of rigctld.
	aclogAddr  string
	rigControl string

	// Where the settings file lives. The file is the source of truth; flags
	// override it. See configfile.go.
	configPath string
}

var (
	cfg          config
	buildVersion = "1.0" // overridden with -ldflags -X main.buildVersion
)

// supportedModesCache holds the rig's supported mode tokens, from `M ?`.
// nil means "not yet asked"; a non-nil empty slice means "asked, got nothing".
var supportedModesCache *[]string

// supportedModes asks rigctld which modes the rig actually supports (`M ?`),
// e.g. "AM CW USB LSB RTTY FM CWR RTTYR PKTLSB PKTUSB FM-D FMN AMN PKTFMN".
//
// Returns nil when it cannot be determined. Callers MUST treat nil as "unknown"
// and behave as before — a capability query that fails must never block a tune.
//
// Why this exists: `M <token> 0` with an unsupported token returns `RPRT 0` and
// the rig silently stays put. Without this check the user gets a red button and a
// read-back mismatch that names the symptom, not the cause.
func supportedModes() []string {
	if supportedModesCache != nil {
		return *supportedModesCache
	}
	replies, err := rigctldSend("M ?")
	if err != nil || len(replies) == 0 {
		return nil
	}
	line := strings.TrimSpace(replies[0])
	if line == "" || strings.HasPrefix(line, "RPRT") {
		return nil
	}
	fields := strings.Fields(line)
	if len(fields) == 0 {
		return nil
	}
	c := fields
	supportedModesCache = &c
	return fields
}

// modeSupported reports whether tok is in the rig's supported list.
//
// Three-valued on purpose: ok=false means "not supported", ok=true means
// "supported", and known=false means "could not determine" — in which case the
// caller should proceed and let the read-back catch it.
func modeSupported(tok string) (ok bool, known bool) {
	modes := supportedModes()
	if modes == nil {
		return true, false
	}
	for _, m := range modes {
		if strings.EqualFold(m, tok) {
			return true, true
		}
	}
	return false, true
}

// ---------------------------------------------------------------------------
// logging
// ---------------------------------------------------------------------------

var logFile *os.File

// setupLog opens the log file for append. The FILE matters: the terminal
// scrolls, and when something is intermittent the only evidence is what was
// written down at the time. Every request logs the exact Hz asked for and the
// exact Hz the rig reports back.
func setupLog(path string) {
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		log.Printf("warning: cannot open log file %s: %v", path, err)
		return
	}
	logFile = f
}

// say writes to stdout and, if open, the log file.
func say(format string, a ...any) {
	msg := fmt.Sprintf(format, a...)
	fmt.Println("  " + msg)
	if logFile != nil {
		fmt.Fprintf(logFile, "%s %s\n", time.Now().Format("2006-01-02 15:04:05"), msg)
		logFile.Sync()
	}
}

// ---------------------------------------------------------------------------
// rigctld conversation
// ---------------------------------------------------------------------------

// rigctldSend opens ONE fresh connection and sends the given commands,
// returning one reply line per command.
//
// A fresh connection per call is deliberate: rigctld caches power state per
// connection, and a stale "off" latch would poison every later request.
func rigctldSend(commands ...string) ([]string, error) {
	conn, err := net.DialTimeout("tcp", cfg.rigctld, rigctldTimeout)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(rigctldTimeout))

	rd := bufio.NewReader(conn)
	replies := make([]string, 0, len(commands))
	for _, cmd := range commands {
		if _, err := fmt.Fprintf(conn, "%s\n", cmd); err != nil {
			return replies, err
		}
		line, err := rd.ReadString('\n')
		if err != nil && line == "" {
			return replies, err
		}
		replies = append(replies, strings.TrimRight(line, "\r\n"))
	}
	return replies, nil
}

// checkReply turns "RPRT -n" into an error.
func checkReply(reply, what string) error {
	if !strings.HasPrefix(reply, "RPRT ") {
		return nil
	}
	fields := strings.Fields(reply)
	if len(fields) < 2 {
		return fmt.Errorf("%s: unparseable reply %q", what, reply)
	}
	var code int
	if _, err := fmt.Sscanf(fields[1], "%d", &code); err != nil {
		return fmt.Errorf("%s: unparseable reply %q", what, reply)
	}
	if code != 0 {
		named, ok := hamlibError[code]
		if !ok {
			named = fmt.Sprintf("hamlib error %d", code)
		}
		return fmt.Errorf("%s: %s", what, named)
	}
	return nil
}

// powerState returns rigctld's power reply and a human label.
// \get_powerstat is allowed even when the rig is powered off.
func powerState() (string, string) {
	replies, err := rigctldSend(`\get_powerstat`)
	if err != nil {
		return "", err.Error()
	}
	if len(replies) == 0 {
		return "", "no reply"
	}
	reply := replies[0]
	if err := checkReply(reply, "get_powerstat"); err != nil {
		return "", err.Error()
	}
	label, ok := map[string]string{"0": "off", "1": "on", "2": "standby", "4": "operate"}[reply]
	if !ok {
		label = "unknown(" + reply + ")"
	}
	return reply, label
}

// rigInfo is the cached result of \dump_caps.
type rigInfo struct {
	ModelName      string `json:"model_name,omitempty"`
	Manufacturer   string `json:"manufacturer,omitempty"`
	HamlibVersion  string `json:"hamlib_version,omitempty"`
	BackendVersion string `json:"backend_version,omitempty"`
	RigType        string `json:"rig_type,omitempty"`
	PortType       string `json:"port_type,omitempty"`
	SerialSpeed    string `json:"serial_speed,omitempty"`
	Error          string `json:"error,omitempty"`
}

var (
	rigInfoCache *rigInfo
	// wanted maps the \dump_caps keys we keep onto our field names.
	wanted = map[string]string{
		"Model name":      "model_name",
		"Mfg name":        "manufacturer",
		"Hamlib version":  "hamlib_version",
		"Backend version": "backend_version",
		"Rig type":        "rig_type",
		"Port type":       "port_type",
		"Serial speed":    "serial_speed",
	}
)

// dumpCaps asks rigctld for the rig's identity — model, port type, Hamlib
// version. Cached after the first success: the rig does not change under a
// running rigctld, and this is a lot of chatter to repeat on every /health.
func dumpCaps() rigInfo {
	if rigInfoCache != nil {
		return *rigInfoCache
	}
	info := rigInfo{}

	conn, err := net.DialTimeout("tcp", cfg.rigctld, rigctldTimeout)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(rigctldTimeout))

	if _, err := fmt.Fprintf(conn, "\\dump_caps\n"); err != nil {
		info.Error = err.Error()
		return info
	}

	rd := bufio.NewReader(conn)
	got := map[string]string{}
	for i := 0; i < maxRigctldOutput; i++ {
		line, err := rd.ReadString('\n')
		line = strings.TrimRight(line, "\r\n")
		if strings.HasPrefix(line, "RPRT") {
			break
		}
		if key, value, ok := strings.Cut(line, ":"); ok {
			if field, keep := wanted[strings.TrimSpace(key)]; keep {
				got[field] = strings.TrimSpace(value)
			}
		}
		if err != nil {
			break
		}
	}

	info.ModelName = got["model_name"]
	info.Manufacturer = got["manufacturer"]
	info.HamlibVersion = got["hamlib_version"]
	info.BackendVersion = got["backend_version"]
	info.RigType = got["rig_type"]
	info.PortType = got["port_type"]
	info.SerialSpeed = got["serial_speed"]

	if info.ModelName != "" || info.HamlibVersion != "" {
		c := info
		rigInfoCache = &c
	}
	return info
}

// ---------------------------------------------------------------------------
// the operations
// ---------------------------------------------------------------------------

type step struct {
	Command string `json:"command"`
	Result  string `json:"result"`
	Error   string `json:"error,omitempty"`
}

type tuneResult struct {
	OK        bool   `json:"ok"`
	DryRun    bool   `json:"dry_run,omitempty"`
	Steps     []step `json:"steps,omitempty"`
	ReadBack  any    `json:"read_back,omitempty"`
	Frequency string `json:"frequency,omitempty"`
	Mode      string `json:"mode,omitempty"`
	Error     string `json:"error,omitempty"`
	Note      string `json:"note,omitempty"`
	Partial   string `json:"partial,omitempty"`
	// ModeUnsupported is set when the rig's own capability list (`M ?`) does not
	// contain the requested mode. Distinct from a read-back mismatch: this is
	// known BEFORE sending, so nothing is sent and the rig is not touched.
	ModeUnsupported bool     `json:"mode_unsupported,omitempty"`
	SupportedModes  []string `json:"supported_modes,omitempty"`
}

type getResult struct {
	OK       bool   `json:"ok"`
	Hz       *int64 `json:"hz"`
	Mode     string `json:"mode,omitempty"`
	Passband *int   `json:"passband,omitempty"`
	Error    string `json:"error,omitempty"`
}

func doGet() getResult {
	if _, label := powerState(); label != "on" {
		return getResult{OK: false, Error: "radio is " + label}
	}

	// NOTE: `m` returns TWO lines — mode then passband. Reading one line leaves
	// the passband in the buffer.
	replies, err := rigctldSend("f", "m")
	if err != nil {
		return getResult{OK: false, Error: err.Error()}
	}
	if len(replies) < 2 {
		return getResult{OK: false, Error: "short reply from rigctld"}
	}
	if strings.HasPrefix(replies[0], "RPRT") {
		return getResult{OK: false, Error: "get_freq: " + replies[0]}
	}
	if strings.HasPrefix(replies[1], "RPRT") {
		return getResult{OK: false, Error: "get_mode: " + replies[1]}
	}

	res := getResult{OK: true, Mode: replies[1]}
	if hz, err := parseInt64(replies[0]); err == nil {
		res.Hz = &hz
	}
	// The passband arrives as a third line only when the mode line is followed
	// by it — read it on a fresh connection to keep this simple and correct.
	if pb, err := readPassband(); err == nil {
		res.Passband = &pb
	}
	return res
}

// readPassband reads the second line of `m` (the passband) on its own connection.
func readPassband() (int, error) {
	conn, err := net.DialTimeout("tcp", cfg.rigctld, rigctldTimeout)
	if err != nil {
		return 0, err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(rigctldTimeout))
	rd := bufio.NewReader(conn)
	fmt.Fprint(conn, "m\n")
	if _, err := rd.ReadString('\n'); err != nil { // mode line
		return 0, err
	}
	line, err := rd.ReadString('\n') // passband line
	if err != nil && line == "" {
		return 0, err
	}
	return parseInt(line)
}

func parseInt(s string) (int, error) {
	var v int
	_, err := fmt.Sscanf(strings.TrimSpace(s), "%d", &v)
	return v, err
}

func parseInt64(s string) (int64, error) {
	var v int64
	_, err := fmt.Sscanf(strings.TrimSpace(s), "%d", &v)
	return v, err
}

// doTune sets frequency, then mode. A spot is BOTH, and that is the order a rig
// is retuned by hand — it also avoids a moment in a data mode on the old
// frequency.
//
// mode may be empty: then only the frequency is set and the rig's mode is left
// alone. That is what the extension sends for an FT8/FT4 spot when the operator
// has said another program (WSJT-X) owns the rig.
func doTune(hz int64, mode string) tuneResult {
	res := tuneResult{}

	// AC Log drives the rig through its own rig interface. It can set the
	// frequency and nothing else — band and mode follow on the rig side, and its
	// set_band/set_mode are unavailable while that interface is on. See aclog.go.
	if cfg.rigControl == "aclog" {
		if cfg.dryRun {
			res.OK = true
			res.DryRun = true
			res.Steps = []step{{
				Command: fmt.Sprintf("CHANGEFREQ %d (via AC Log)", hz),
				Result:  "dry run — not sent",
			}}
			return res
		}
		res.Steps = []step{{
			Command: fmt.Sprintf("CHANGEFREQ %d (via AC Log)", hz),
		}}
		if err := aclogSetFreq(hz); err != nil {
			res.Error = err.Error()
			return res
		}
		res.Steps[0].Result = "sent"
		res.OK = true
		// NO read-back. ACLog would report what its own rig interface believes,
		// not what the rig says — a different thing wearing the same name. Say so
		// instead of reporting a verification that did not happen.
		res.Note = "mode is not set through AC Log; no read-back verification is " +
			"possible on this path"
		return res
	}

	if cfg.dryRun {
		res.OK = true
		res.DryRun = true
		res.Steps = []step{
			{Command: fmt.Sprintf("F %d", hz), Result: "dry run — not sent"},
		}
		if mode != "" {
			res.Steps = append(res.Steps, step{
				Command: fmt.Sprintf("M %s 0", mode), Result: "dry run — not sent",
			})
		}
		return res
	}

	// Power check first, so "radio is off" is reported as itself.
	if _, label := powerState(); label != "on" {
		res.Error = "radio is " + label
		return res
	}

	// Capability check BEFORE anything is sent. `M <token> 0` with a token the rig
	// does not know returns RPRT 0 and silently does nothing — so catch it here,
	// where the cause is knowable, rather than at the read-back where only the
	// symptom is. Nothing is transmitted and the rig is not touched.
	if mode != "" {
		if ok, known := modeSupported(mode); known && !ok {
			res.OK = false
			res.ModeUnsupported = true
			res.SupportedModes = supportedModes()
			res.Error = fmt.Sprintf(
				"this rig does not support mode %q — nothing was sent (supported: %s)",
				mode, strings.Join(res.SupportedModes, " "))
			return res
		}
	}

	commands := []string{fmt.Sprintf("F %d", hz)}
	if mode != "" {
		// Passband 0 is RIG_PASSBAND_NORMAL: also select the mode's default
		// filter width. That is intended — tuning to a spot sets the rig up for
		// the spot. (-1 = RIG_PASSBAND_NOCHANGE would preserve the operator's own
		// width instead; one line to change if that is ever preferred.)
		commands = append(commands, fmt.Sprintf("M %s 0", mode))
	}

	replies, err := rigctldSend(commands...)
	if err != nil {
		res.Error = fmt.Sprintf("cannot reach rigctld at %s: %v", cfg.rigctld, err)
		return res
	}

	for i, cmd := range commands {
		entry := step{Command: cmd}
		if i < len(replies) {
			entry.Result = replies[i]
			if e := checkReply(replies[i], cmd); e != nil {
				entry.Error = e.Error()
			}
		}
		res.Steps = append(res.Steps, entry)
	}

	// --- read back and verify, because RPRT 0 is not proof ---
	actual := doGet()
	res.ReadBack = actual
	ok := true

	if actual.OK && actual.Hz != nil {
		if *actual.Hz != hz {
			ok = false
			res.Frequency = fmt.Sprintf("asked %d Hz, rig reports %d Hz", hz, *actual.Hz)
		}
		// Only verify the mode if we asked for one. With mode omitted the rig's
		// mode is deliberately untouched, so there is nothing to compare.
		if mode != "" {
			if !strings.EqualFold(actual.Mode, mode) {
				ok = false
				reported := actual.Mode
				if reported == "" {
					reported = "unknown"
				}
				res.Mode = fmt.Sprintf("asked %s, rig reports %s", mode, reported)
			}
		} else {
			res.Mode = "not requested — left as-is"
		}
	} else {
		ok = false
		res.Note = "could not read back: " + actual.Error
	}

	res.OK = ok
	if !ok {
		var accepted []string
		for _, s := range res.Steps {
			if s.Result == "RPRT 0" {
				accepted = append(accepted, s.Command)
			}
		}
		if len(accepted) > 0 {
			res.Partial = "commands accepted: " + strings.Join(accepted, ", ")
		}
	}
	return res
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

func writeJSON(w http.ResponseWriter, code int, payload any) {
	body, _ := json.MarshalIndent(payload, "", "  ")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.WriteHeader(code)
	w.Write(body)
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	_, label := powerState()
	info := dumpCaps()
	modes := supportedModes()
	if modes == nil {
		modes = []string{}
	}
	payload := map[string]any{
		"ok":             true,
		"bridge":         "up",
		"bridge_version": buildVersion,
		"rigctld":        cfg.rigctld,
		"rig_power":      label,
		"dry_run":        cfg.dryRun,
		"rig":            info,
		// The rig's own mode list, from `M ?`. The extension uses this to grey
		// out a Tune button for a mode this rig cannot do, instead of sending a
		// command that would silently do nothing.
		"supported_modes": modes,
		// Whether QSO logging is configured, so the extension can hide the
		// button rather than offering something that will fail.
		"logging": map[string]any{
			"configured": cfg.logTarget != "",
			"target":     cfg.logTarget,
			"address":    cfg.logAddr,
			"available":  adapterNames(),
		},
		// How the rig is reached. "aclog" means no read-back verification is
		// possible, and the extension says so rather than hiding it.
		"rig_control": map[string]any{
			"via":        cfg.rigControl,
			"verifiable": cfg.rigControl != "aclog",
		},
	}
	writeJSON(w, http.StatusOK, payload)
}

func handleGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, doGet())
}

type tuneRequest struct {
	Hz       *int64 `json:"hz"`
	Mode     string `json:"mode"`
	Callsign string `json:"callsign"`
	Band     string `json:"band"`
	Ref      string `json:"ref"`
}

func handleTune(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	var req tuneRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad JSON: " + err.Error()})
		return
	}
	if req.Hz == nil || *req.Hz <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok": false, "error": "hz must be a positive integer (Hz)",
		})
		return
	}
	mode := strings.TrimSpace(req.Mode)

	summary := fmt.Sprintf("tune %s %d Hz %s", orQuestion(req.Callsign), *req.Hz, mode)
	say("REQUEST %s  band=%q ref=%q", strings.TrimSpace(summary), req.Band, req.Ref)

	res := doTune(*req.Hz, mode)

	rigHz := "?"
	if rb, ok := res.ReadBack.(getResult); ok && rb.Hz != nil {
		rigHz = fmt.Sprintf("%d", *rb.Hz)
	}
	rigMode := ""
	if rb, ok := res.ReadBack.(getResult); ok {
		rigMode = rb.Mode
	}
	say("RESULT  asked=%d %s  rig=%s %s  ok=%v", *req.Hz, mode, rigHz, rigMode, res.OK)
	if !res.OK {
		for _, why := range []string{res.Frequency, res.Mode, res.Error, res.Note} {
			if why != "" {
				say("  WHY %s", why)
			}
		}
	}

	code := http.StatusOK
	if !res.OK {
		code = http.StatusBadGateway
	}
	writeJSON(w, code, res)
}

func orQuestion(s string) string {
	if strings.TrimSpace(s) == "" {
		return "?"
	}
	return s
}

// ---------------------------------------------------------------------------
// QSO logging
// ---------------------------------------------------------------------------

type logRequest struct {
	Callsign string `json:"callsign"`
	MyCall   string `json:"mycall"`
	Operator string `json:"operator"`
	Band     string `json:"band"`
	FreqHz   int64  `json:"hz"`
	Mode     string `json:"mode"`
	RSTSent  string `json:"rst_sent"`
	RSTRcvd  string `json:"rst_rcvd"`
	ParkRef  string `json:"ref"`
	ParkName string `json:"park_name"`
	TXPower  string `json:"tx_power"`
	Comment  string `json:"comment"`
}

func handleLog(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if cfg.logTarget == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok": false,
			"error": "QSO logging is not configured — start the bridge with " +
				"-log-target and -log-addr (targets: " + adapterNames() + ")",
			"configured": false,
		})
		return
	}

	var req logRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad JSON: " + err.Error()})
		return
	}

	q := QSO{
		Callsign: strings.TrimSpace(req.Callsign),
		MyCall:   strings.TrimSpace(req.MyCall),
		Operator: strings.TrimSpace(req.Operator),
		Band:     req.Band,
		FreqHz:   req.FreqHz,
		Mode:     req.Mode,
		RSTSent:  req.RSTSent,
		RSTRcvd:  req.RSTRcvd,
		TXPower:  req.TXPower,
		ParkRef:  req.ParkRef,
		ParkName: req.ParkName,
		Comment:  req.Comment,
		When:     time.Now(),
	}

	say("LOG %s %s %s %s -> %s", q.Callsign, q.Band, q.Mode, q.ParkRef, cfg.logTarget)

	if err := sendQSO(cfg.logTarget, cfg.logAddr, q); err != nil {
		say("  LOG FAILED: %v", err)
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	say("  LOG sent to %s at %s", cfg.logTarget, cfg.logAddr)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"target":   cfg.logTarget,
		"address":  cfg.logAddr,
		"callsign": q.Callsign,
		"band":     q.Band,
		"mode":     adifMode(q.Mode),
	})
}

// ---------------------------------------------------------------------------

func main() {
	httpAddr := flag.String("addr", defaultHTTPAddr, "HTTP listen address")
	rigctld := flag.String("rigctld", defaultRigctld, "rigctld host:port")
	dryRun := flag.Bool("dry-run", false, "log commands, never write to the rig")
	logPath := flag.String("log", "", "log file (default: ~/.pota-bridge.log; '-' for none)")

	// QSO logging to an external logger. Both must be set for it to be enabled;
	// leaving -log-target empty turns the feature off and the extension hides
	// its button rather than offering something that will fail.
	logTarget := flag.String("log-target", "", "log QSOs to an external logger: "+adapterNames())
	logAddr := flag.String("log-addr", "", "logger address as host:port (n1mm default: 127.0.0.1:12060)")

	// Rig control can go through rigctld (default, cross-platform) or through
	// AC Log's own rig interface. See aclog.go for why that is a choice and not
	// a replacement.
	rigControl := flag.String("rig-control", "rigctld", "how to reach the rig: rigctld or aclog")
	aclogAddr := flag.String("aclog-addr", "", "AC Log TCP API address, host:port (default 127.0.0.1:1100)")
	configPath := flag.String("config", "", "settings file (default: the per-OS config directory)")

	flag.Parse()

	// Which flags were actually SET, as opposed to merely having a default. Only
	// these override the file — and the UI reports them, so a setting cannot
	// appear editable while being silently ignored.
	given := map[string]bool{}
	flag.Visit(func(f *flag.Flag) { given[f.Name] = true })

	if *logPath == "" {
		if home, err := os.UserHomeDir(); err == nil {
			*logPath = filepath.Join(home, ".pota-bridge.log")
		}
	}
	cfgPath := *configPath
	if cfgPath == "" {
		cfgPath = defaultConfigPath()
	}

	fileCfg, err := loadConfig(cfgPath)
	if err != nil {
		// A broken config is fatal rather than ignored: starting with defaults
		// would silently discard whatever the operator set.
		log.Fatalf("config: %v", err)
	}

	// Defaults, then the file, then any flag that was actually given.
	cfg = config{
		httpAddr:   defaultHTTPAddr,
		rigctld:    defaultRigctld,
		logTarget:  "",
		logAddr:    "",
		rigControl: "rigctld",
		aclogAddr:  "",
		logPath:    *logPath,
		configPath: cfgPath,
	}
	applyConfig(fileCfg)

	if given["addr"] {
		cfg.httpAddr = *httpAddr
		overrideValues["http_addr"] = *httpAddr
		noteOverride("http_addr", "-addr")
	}
	if given["rigctld"] {
		cfg.rigctld = *rigctld
		overrideValues["rigctld"] = *rigctld
		noteOverride("rigctld", "-rigctld")
	}
	if given["rig-control"] {
		cfg.rigControl = strings.ToLower(strings.TrimSpace(*rigControl))
		overrideValues["rig_control"] = cfg.rigControl
		noteOverride("rig_control", "-rig-control")
	}
	if given["aclog-addr"] {
		cfg.aclogAddr = strings.TrimSpace(*aclogAddr)
		overrideValues["aclog_addr"] = cfg.aclogAddr
		noteOverride("aclog_addr", "-aclog-addr")
	}
	if given["log-target"] {
		cfg.logTarget = strings.ToLower(strings.TrimSpace(*logTarget))
		overrideValues["log_target"] = cfg.logTarget
		noteOverride("log_target", "-log-target")
	}
	if given["log-addr"] {
		cfg.logAddr = strings.TrimSpace(*logAddr)
		overrideValues["log_addr"] = cfg.logAddr
		noteOverride("log_addr", "-log-addr")
	}
	if given["log"] {
		cfg.logPath = *logPath
		overrideValues["log_path"] = *logPath
		noteOverride("log_path", "-log")
	}
	if given["dry-run"] {
		cfg.dryRun = *dryRun
		overrideValues["dry_run"] = map[bool]string{true: "true", false: "false"}[*dryRun]
		noteOverride("dry_run", "-dry-run")
	}

	fmt.Printf("pota-bridge listening on http://%s\n", cfg.httpAddr)
	fmt.Printf("  settings: %s\n", cfg.configPath)
	if len(overrides) > 0 {
		names := make([]string, 0, len(overrides))
		for f, why := range overrides {
			names = append(names, f+" ("+why+")")
		}
		sort.Strings(names)
		fmt.Printf("  overridden by flags: %s\n", strings.Join(names, ", "))
	}
	fmt.Printf("  settings page: http://%s/\n", cfg.httpAddr)
	if cfg.rigControl == "aclog" {
		addr := cfg.aclogAddr
		if addr == "" {
			addr = aclogAdapter{}.DefaultAddr()
		}
		fmt.Printf("  rig control: through AC Log at %s\n", addr)
		fmt.Printf("    (no read-back verification — see the README)\n")
	} else {
		fmt.Printf("  rigctld at %s\n", cfg.rigctld)
	}
	if cfg.dryRun {
		fmt.Printf("  dry run: ON — nothing will move\n")
	} else {
		fmt.Printf("  dry run: off\n")
	}
	if cfg.logPath != "" && cfg.logPath != "-" {
		setupLog(cfg.logPath)
		fmt.Printf("  logging to %s\n", cfg.logPath)
	}
	if cfg.logTarget != "" {
		a, ok := adapters[cfg.logTarget]
		if !ok {
			log.Fatalf("unknown -log-target %q (have: %s)", cfg.logTarget, adapterNames())
		}
		if cfg.logAddr == "" {
			log.Fatalf("-log-target %s needs -log-addr host:port", cfg.logTarget)
		}
		fmt.Printf("  QSO logging: %s\n", a.Describe())
		fmt.Printf("    to %s\n", cfg.logAddr)
	} else {
		fmt.Printf("  QSO logging: off\n")
	}
	if _, label := powerState(); label != "" {
		fmt.Printf("  rig power: %s\n", label)
	}
	fmt.Println()

	mux := http.NewServeMux()
	// Every request goes through the Host check — see hostAllowed in
	// configfile.go. Without it, a page on a domain pointing at 127.0.0.1 would
	// be same-origin with the bridge as far as the browser is concerned, and
	// could read and rewrite this machine's settings.
	guarded := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !hostAllowed(r.Host) {
				http.Error(w, "bad Host header", http.StatusForbidden)
				return
			}
			h(w, r)
		}
	}

	mux.HandleFunc("/health", guarded(handleHealth))
	mux.HandleFunc("/get", guarded(handleGet))
	mux.HandleFunc("/tune", guarded(handleTune))
	mux.HandleFunc("/log", guarded(handleLog))

	// The settings page and its API. Served by the bridge, so same-origin with
	// it: no CORS, no token, and no other origin can reach it.
	mux.HandleFunc("/api/config", guarded(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			handleConfigGet(w, r)
		case http.MethodPost:
			handleConfigPost(w, r)
		default:
			http.Error(w, "GET or POST", http.StatusMethodNotAllowed)
		}
	}))
	mux.HandleFunc("/", guarded(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		handleConfigPage(w, r)
	}))

	srv := &http.Server{
		Addr:              cfg.httpAddr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
