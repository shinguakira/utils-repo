package fsutil

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// WalkDir returns a list of paths under dir.
// If recursive is true, it descends into subdirectories.
// filesOnly: only include files. dirsOnly: only include directories.
func WalkDir(dir string, recursive, filesOnly, dirsOnly bool) ([]string, error) {
	var results []string
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		full := filepath.Join(dir, entry.Name())
		if entry.IsDir() {
			if !filesOnly {
				results = append(results, full)
			}
			if recursive {
				sub, err := WalkDir(full, recursive, filesOnly, dirsOnly)
				if err != nil {
					return nil, err
				}
				results = append(results, sub...)
			}
		} else {
			if !dirsOnly {
				results = append(results, full)
			}
		}
	}
	return results, nil
}

var sizeRe = regexp.MustCompile(`(?i)^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)?$`)

// ParseSize parses a human-readable size string ("10mb", "512kb", "2gb") to bytes.
func ParseSize(s string) (int64, error) {
	m := sizeRe.FindStringSubmatch(strings.TrimSpace(s))
	if m == nil {
		return 0, fmt.Errorf("Invalid size: %q", s)
	}
	n, _ := strconv.ParseFloat(m[1], 64)
	units := map[string]int64{
		"b": 1, "kb": 1024, "mb": 1024 * 1024,
		"gb": 1024 * 1024 * 1024, "tb": 1024 * 1024 * 1024 * 1024,
	}
	unit := strings.ToLower(m[2])
	if unit == "" {
		unit = "b"
	}
	mult, ok := units[unit]
	if !ok {
		return 0, fmt.Errorf("Invalid size unit: %q", m[2])
	}
	return int64(n * float64(mult)), nil
}

// FileSize returns the byte size of a file.
func FileSize(path string) (int64, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

// EnsureDir creates a directory (and all parents) if it does not exist.
func EnsureDir(dir string) error {
	return os.MkdirAll(dir, fs.ModePerm)
}

// HashFile computes the SHA-256 hex digest of a file via streaming.
func HashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
