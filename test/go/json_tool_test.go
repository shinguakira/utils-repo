package integration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestJsonTool(t *testing.T) {
	t.Run("merge", func(t *testing.T) {
		t.Run("deep-merges two JSON files — later file wins on conflict", func(t *testing.T) {
			res := run(t, "json-tool", "merge", R("json/base.json"), R("json/override.json"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			server := result["server"].(map[string]any)
			if server["host"] != "prod-server" {
				t.Errorf("server.host = %v", server["host"])
			}
			if server["port"] != float64(443) {
				t.Errorf("server.port = %v", server["port"])
			}
			if server["ssl"] != true {
				t.Errorf("server.ssl = %v", server["ssl"])
			}
		})

		t.Run("merge requires at least 2 files → non-zero exit", func(t *testing.T) {
			res := run(t, "json-tool", "merge", R("json/base.json"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})

	t.Run("get", func(t *testing.T) {
		t.Run("retrieves a deeply nested value", func(t *testing.T) {
			res := run(t, "json-tool", "get", R("json/nested.json"), "a.b.c")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var val any
			json.Unmarshal([]byte(res.Stdout), &val)
			if val != "deep-value" {
				t.Errorf("got %v", val)
			}
		})

		t.Run("retrieves a numeric value", func(t *testing.T) {
			res := run(t, "json-tool", "get", R("json/nested.json"), "a.b.d")
			var val any
			json.Unmarshal([]byte(res.Stdout), &val)
			if val != float64(42) {
				t.Errorf("got %v", val)
			}
		})

		t.Run("exits non-zero for missing key", func(t *testing.T) {
			res := run(t, "json-tool", "get", R("json/nested.json"), "x.y.z")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
			if !strings.Contains(res.Stderr, "Key not found") {
				t.Errorf("stderr: %s", res.Stderr)
			}
		})
	})

	t.Run("set", func(t *testing.T) {
		t.Run("sets a value and prints modified JSON", func(t *testing.T) {
			res := run(t, "json-tool", "set", R("json/nested.json"), "a.b.c", `"new-value"`)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			ab := result["a"].(map[string]any)["b"].(map[string]any)
			if ab["c"] != "new-value" {
				t.Errorf("a.b.c = %v", ab["c"])
			}
			if ab["d"] != float64(42) {
				t.Errorf("a.b.d = %v", ab["d"])
			}
		})

		t.Run("sets a numeric value", func(t *testing.T) {
			res := run(t, "json-tool", "set", R("json/base.json"), "server.port", "9090")
			var result map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			if result["server"].(map[string]any)["port"] != float64(9090) {
				t.Errorf("server.port = %v", result["server"].(map[string]any)["port"])
			}
		})

		t.Run("writes modified JSON to --output file", func(t *testing.T) {
			dir := t.TempDir()
			outFile := filepath.Join(dir, "out.json")
			res := run(t, "json-tool", "set", R("json/base.json"), "debug", "false", "-o", outFile)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			data, _ := os.ReadFile(outFile)
			var result map[string]any
			json.Unmarshal(data, &result)
			if result["debug"] != false {
				t.Errorf("debug = %v", result["debug"])
			}
		})
	})

	t.Run("del", func(t *testing.T) {
		t.Run("removes a key from the output", func(t *testing.T) {
			res := run(t, "json-tool", "del", R("json/base.json"), "debug")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			if _, ok := result["debug"]; ok {
				t.Error("debug should be removed")
			}
			if _, ok := result["server"]; !ok {
				t.Error("server should remain")
			}
		})

		t.Run("removes a nested key", func(t *testing.T) {
			res := run(t, "json-tool", "del", R("json/nested.json"), "a.b.c")
			var result map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			ab := result["a"].(map[string]any)["b"].(map[string]any)
			if _, ok := ab["c"]; ok {
				t.Error("a.b.c should be removed")
			}
			if ab["d"] != float64(42) {
				t.Error("a.b.d should remain")
			}
		})
	})

	t.Run("keys", func(t *testing.T) {
		t.Run("lists top-level keys one per line", func(t *testing.T) {
			res := run(t, "json-tool", "keys", R("json/base.json"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			keys := strings.Split(strings.TrimSpace(res.Stdout), "\n")
			has := func(want string) bool {
				for _, k := range keys {
					if strings.TrimSpace(k) == want {
						return true
					}
				}
				return false
			}
			if !has("server") || !has("database") || !has("debug") {
				t.Errorf("keys = %v", keys)
			}
		})

		t.Run("lists keys at a nested path", func(t *testing.T) {
			res := run(t, "json-tool", "keys", R("json/nested.json"), "a.b")
			keys := strings.Split(strings.TrimSpace(res.Stdout), "\n")
			has := func(want string) bool {
				for _, k := range keys {
					if strings.TrimSpace(k) == want {
						return true
					}
				}
				return false
			}
			if !has("c") || !has("d") {
				t.Errorf("keys = %v", keys)
			}
		})
	})

	t.Run("fmt", func(t *testing.T) {
		t.Run("pretty-prints a JSON file", func(t *testing.T) {
			dir := t.TempDir()
			compact := filepath.Join(dir, "compact.json")
			os.WriteFile(compact, []byte(`{"a":1,"b":2}`), 0644)
			res := run(t, "json-tool", "fmt", compact)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			if !strings.Contains(res.Stdout, "\n") {
				t.Error("expected newlines in pretty-printed output")
			}
			var result map[string]any
			if err := json.Unmarshal([]byte(res.Stdout), &result); err != nil {
				t.Fatalf("invalid JSON: %v", err)
			}
		})

		t.Run("exits non-zero for invalid JSON", func(t *testing.T) {
			res := run(t, "json-tool", "fmt", R("json/invalid.json"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
			if !strings.Contains(res.Stderr, "Invalid JSON") {
				t.Errorf("stderr: %s", res.Stderr)
			}
		})
	})

	t.Run("diff", func(t *testing.T) {
		t.Run("shows added removed and changed keys", func(t *testing.T) {
			res := run(t, "json-tool", "diff", R("json/base.json"), R("json/override.json"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			out := stripAnsi(res.Stdout)
			if !strings.Contains(out, "server.host") {
				t.Error("expected server.host in diff output")
			}
			if !strings.Contains(out, "logging") {
				t.Error("expected logging (added) in diff output")
			}
			if !strings.Contains(out, "database") {
				t.Error("expected database (removed) in diff output")
			}
		})

		t.Run("diff requires 2 files → non-zero exit", func(t *testing.T) {
			res := run(t, "json-tool", "diff", R("json/base.json"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})

	t.Run("error cases", func(t *testing.T) {
		t.Run("unknown command → non-zero exit", func(t *testing.T) {
			res := run(t, "json-tool", "badcmd", R("json/base.json"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})

		t.Run("invalid JSON file → non-zero exit", func(t *testing.T) {
			res := run(t, "json-tool", "fmt", R("json/invalid.json"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})
}
