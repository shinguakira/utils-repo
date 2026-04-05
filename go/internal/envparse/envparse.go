package envparse

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// Entry holds one key=value pair from an env or properties file.
type Entry struct {
	Key   string
	Value string
}

// ParseEnv parses a .env file text.
// Returns entries and comment lines (without the leading # character).
func ParseEnv(text string) (entries []Entry, comments []string) {
	for _, line := range splitLines(text) {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			comments = append(comments, strings.TrimSpace(line[1:]))
			continue
		}
		eq := strings.IndexByte(line, '=')
		if eq == -1 {
			continue
		}
		key := strings.TrimSpace(line[:eq])
		val := line[eq+1:]
		val = unquote(val)
		if key != "" {
			entries = append(entries, Entry{Key: key, Value: val})
		}
	}
	return
}

// propSplitRe splits a properties line on the first = or :
var propSplitRe = regexp.MustCompile(`^([^=:]+)[=:](.*)$`)

// ParseProperties parses a Java .properties file text.
// filename is used only to detect the Spring profile name.
// Returns entries, comment lines (without # or !), and profile (may be empty).
func ParseProperties(text, filename string) (entries []Entry, comments []string, profile string) {
	// Join continuation lines (backslash at end of line)
	joined := regexp.MustCompile(`\\\r?\n\s*`).ReplaceAllString(text, "")

	for _, line := range splitLines(joined) {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") || strings.HasPrefix(line, "!") {
			comments = append(comments, strings.TrimSpace(line[1:]))
			continue
		}
		m := propSplitRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		key := strings.TrimSpace(m[1])
		val := strings.TrimSpace(m[2])
		if key != "" {
			entries = append(entries, Entry{Key: key, Value: val})
		}
	}

	// Spring profile detection
	base := filepath.Base(filename)
	re := regexp.MustCompile(`(?i)^application-(.+)\.properties$`)
	if pm := re.FindStringSubmatch(base); pm != nil {
		profile = pm[1]
	}
	return
}

// InferType applies type inference to a string value, returning:
// bool, int64, float64, []string, or string.
func InferType(val string) any {
	lower := strings.ToLower(val)
	if lower == "true" {
		return true
	}
	if lower == "false" {
		return false
	}
	// Integer
	if regexp.MustCompile(`^\d+$`).MatchString(val) {
		if n, err := strconv.ParseInt(val, 10, 64); err == nil {
			return n
		}
	}
	// Float
	if regexp.MustCompile(`^\d+\.\d+$`).MatchString(val) {
		if f, err := strconv.ParseFloat(val, 64); err == nil {
			return f
		}
	}
	// Comma-separated list (no spaces around commas, at least one comma)
	if regexp.MustCompile(`^[^,\s]+(,[^,\s]+)+$`).MatchString(val) {
		return strings.Split(val, ",")
	}
	return val
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func splitLines(s string) []string {
	return strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n")
}

func unquote(s string) string {
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') ||
			(s[0] == '\'' && s[len(s)-1] == '\'') {
			return s[1 : len(s)-1]
		}
	}
	return s
}
