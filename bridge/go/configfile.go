package main

// configfile.go — the bridge's settings, on disk.
//
// WHY A FILE AT ALL
//
// Every setting used to be a command-line flag. Under systemd that means the only
// record of the configuration is an ExecStart line in a unit file — invisible, and
// awkward to change. That cost us twice: the installer had nowhere to ask, and
// changing logger meant editing a systemd unit.
//
// So the file is the source of truth and the flags become overrides, for testing
// one-off values without editing anything. When a flag is set the UI says so,
// because a setting that appears to be ignored is worse than one that is absent.
//
// SECURITY
//
// The config UI is served BY the bridge, so it is same-origin with it — the
// browser's own rules protect it, and no token is needed. Two things make that
// safe rather than merely convenient:
//
//   1. No CORS header on the config paths. A hostile page cannot read or write
//      them, and a JSON POST cannot be made as a "simple request", so the
//      preflight is refused.
//   2. Host header validation on every request. This is the DNS-rebinding fix:
//      without it, a page on attacker.example pointing at 127.0.0.1 would be
//      same-origin as far as the browser is concerned. With it, the request is
//      refused because the Host is not loopback. (The same class of bug as
//      CVE-2026-81092 in mcp-go.)

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// bridgeConfig is what the file holds. Every field is optional; a missing field
// keeps its default, so a file written by an older version still loads.
type bridgeConfig struct {
	// HTTP is where the bridge listens, and so where the config UI is.
	HTTPAddr string `json:"http_addr,omitempty"`

	// The rig.
	Rigctld    string `json:"rigctld,omitempty"`
	RigControl string `json:"rig_control,omitempty"`
	ACLogAddr  string `json:"aclog_addr,omitempty"`

	// QSO logging.
	LogTarget string `json:"log_target,omitempty"`
	LogAddr   string `json:"log_addr,omitempty"`

	// Behaviour.
	DryRun  bool   `json:"dry_run,omitempty"`
	LogPath string `json:"log_path,omitempty"`

	// CW XIT: the transmitter offset, in Hz, applied on a tune that lands in a CW
	// mode and switched off on any other mode. Zero means the feature is off.
	// Signed by nature: +250 and -250 are different offsets, not a magnitude.
	CWXITOffset int `json:"cw_xit_offset,omitempty"`
}

// defaultConfigPath is per-OS, following each platform's convention rather than
// dropping a dotfile in the home directory.
func defaultConfigPath() string {
	switch runtime.GOOS {
	case "windows":
		if d := os.Getenv("APPDATA"); d != "" {
			return filepath.Join(d, "pota-bridge", "config.json")
		}
	case "darwin":
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, "Library", "Application Support", "pota-bridge", "config.json")
		}
	default:
		if d := os.Getenv("XDG_CONFIG_HOME"); d != "" {
			return filepath.Join(d, "pota-bridge", "config.json")
		}
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, ".config", "pota-bridge", "config.json")
		}
	}
	return "pota-bridge.json"
}

// loadConfig reads the file. A missing file is not an error — it means defaults,
// which is the state a fresh install is in.
func loadConfig(path string) (bridgeConfig, error) {
	var c bridgeConfig
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return c, nil
		}
		return c, err
	}
	if err := json.Unmarshal(data, &c); err != nil {
		return c, fmt.Errorf("%s is not valid JSON: %w", path, err)
	}
	return c, nil
}

// saveConfig writes the file, creating the directory if needed.
//
// Written to a temporary file and renamed, so a crash mid-write cannot leave a
// truncated config that the next start would refuse to parse.
func saveConfig(path string, c bridgeConfig) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')

	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// ---------------------------------------------------------------------------
// Flags override the file
// ---------------------------------------------------------------------------

// overrides records which settings a command-line flag is forcing, so the UI can
// say so. A setting that appears editable but is silently ignored is worse than
// one that is absent.
var overrides = map[string]string{}

func noteOverride(field, why string) { overrides[field] = why }

// ---------------------------------------------------------------------------
// Host header validation — the DNS rebinding fix
// ---------------------------------------------------------------------------

// loopbackHosts are the Host values the bridge will answer.
//
// A browser sends the Host of the URL it was given, so a page on
// attacker.example that resolves to 127.0.0.1 sends "Host: attacker.example".
// Without this check the bridge would answer, and the browser would treat the
// reply as same-origin with that page — which is the whole attack.
func hostAllowed(host string) bool {
	h := strings.ToLower(host)
	// Strip the port.
	if i := strings.LastIndex(h, ":"); i != -1 {
		// Careful with IPv6 literals like [::1]:8730.
		if j := strings.LastIndex(h, "]"); j != -1 {
			h = h[:j+1]
		} else {
			h = h[:i]
		}
	}
	switch h {
	case "127.0.0.1", "localhost", "[::1]", "::1":
		return true
	}
	return false
}

// applyConfig copies the file's values into the running config, leaving anything
// the file does not set at its default.
func applyConfig(c bridgeConfig) {
	if c.HTTPAddr != "" {
		cfg.httpAddr = c.HTTPAddr
	}
	if c.Rigctld != "" {
		cfg.rigctld = c.Rigctld
	}
	if c.RigControl != "" {
		cfg.rigControl = c.RigControl
	}
	if c.ACLogAddr != "" {
		cfg.aclogAddr = c.ACLogAddr
	}
	if c.LogTarget != "" {
		cfg.logTarget = c.LogTarget
	}
	if c.LogAddr != "" {
		cfg.logAddr = c.LogAddr
	}
	if c.LogPath != "" {
		cfg.logPath = c.LogPath
	}
	cfg.dryRun = c.DryRun
	cfg.cwXITOffset = c.CWXITOffset
}

// currentConfig is the reverse, for writing the file and showing the UI.
func currentConfig() bridgeConfig {
	return bridgeConfig{
		HTTPAddr:   cfg.httpAddr,
		Rigctld:    cfg.rigctld,
		RigControl: cfg.rigControl,
		ACLogAddr:  cfg.aclogAddr,
		LogTarget:  cfg.logTarget,
		LogAddr:    cfg.logAddr,
		DryRun:     cfg.dryRun,
		LogPath:    cfg.logPath,

		CWXITOffset: cfg.cwXITOffset,
	}
}
