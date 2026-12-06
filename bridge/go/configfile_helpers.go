package main

// small helpers used by the config UI. Kept separate so configui.go reads as the
// UI and the handlers, not as file plumbing.

import (
	"os"
	"path/filepath"
	"strconv"
)

func osOpenAppend(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0o644)
}

func filepathDir(path string) string { return filepath.Dir(path) }

func dirWritable(dir string) bool {
	if dir == "" {
		return false
	}
	// A directory that does not exist yet is fine if its parent is writable —
	// saveConfig creates it.
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		return dirWritable(filepath.Dir(dir))
	}
	f, err := os.CreateTemp(dir, ".writetest")
	if err != nil {
		return false
	}
	name := f.Name()
	f.Close()
	os.Remove(name)
	return true
}

// reapplyOverrides restores any value a command-line flag is forcing, after the
// file has been applied. A flag beats the file, and that has to hold even when
// the file was just rewritten.
func reapplyOverrides() {
	if v, ok := overrideValues["http_addr"]; ok {
		cfg.httpAddr = v
	}
	if v, ok := overrideValues["rigctld"]; ok {
		cfg.rigctld = v
	}
	if v, ok := overrideValues["rig_control"]; ok {
		cfg.rigControl = v
	}
	if v, ok := overrideValues["aclog_addr"]; ok {
		cfg.aclogAddr = v
	}
	if v, ok := overrideValues["log_target"]; ok {
		cfg.logTarget = v
	}
	if v, ok := overrideValues["log_addr"]; ok {
		cfg.logAddr = v
	}
	if v, ok := overrideValues["log_path"]; ok {
		cfg.logPath = v
	}
	if v, ok := overrideValues["dry_run"]; ok {
		cfg.dryRun = v == "true"
	}
	if v, ok := overrideValues["cw_xit_offset"]; ok {
		if n, err := strconv.Atoi(v); err == nil {
			cfg.cwXITOffset = n
		}
	}
}

// overrideValues holds the raw flag values, so they can be re-applied.
var overrideValues = map[string]string{}
