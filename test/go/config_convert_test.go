package integration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestConfigConvert(t *testing.T) {
	t.Run("env parsing", func(t *testing.T) {
		t.Run("converts basic .env to nested JSON", func(t *testing.T) {
			res := run(t, "config-convert", R("env/basic.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			if err := json.Unmarshal([]byte(res.Stdout), &obj); err != nil {
				t.Fatalf("invalid JSON: %v\noutput: %s", err, res.Stdout)
			}
		})

		t.Run("infers boolean integer float and array types", func(t *testing.T) {
			res := run(t, "config-convert", R("env/typed.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			// typed.env has: DEBUG=true, PORT=8080, RATIO=3.14, TAGS=alpha,beta,gamma
			if obj["DEBUG"] != true {
				t.Errorf("DEBUG = %v, want true", obj["DEBUG"])
			}
			if obj["PORT"] != float64(8080) {
				t.Errorf("PORT = %v, want 8080", obj["PORT"])
			}
			if obj["RATIO"] != 3.14 {
				t.Errorf("RATIO = %v, want 3.14", obj["RATIO"])
			}
		})

		t.Run("strips surrounding quotes from values", func(t *testing.T) {
			res := run(t, "config-convert", R("env/quoted.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			// quoted.env has: SINGLE='hello world', DOUBLE="hello world"
			if obj["SINGLE"] != "hello world" {
				t.Errorf("SINGLE = %v", obj["SINGLE"])
			}
			if obj["DOUBLE"] != "hello world" {
				t.Errorf("DOUBLE = %v", obj["DOUBLE"])
			}
		})

		t.Run("includes __comments__ with --comments flag", func(t *testing.T) {
			res := run(t, "config-convert", "--comments", R("env/comments.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			if _, ok := obj["__comments__"]; !ok {
				t.Error("expected __comments__ key")
			}
		})

		t.Run("--no-infer keeps all values as strings", func(t *testing.T) {
			res := run(t, "config-convert", "--no-infer", R("env/typed.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			// DEBUG=true should remain the string "true" with --no-infer
			if obj["DEBUG"] != "true" {
				t.Errorf("DEBUG = %v (%T), want string 'true'", obj["DEBUG"], obj["DEBUG"])
			}
		})

		t.Run("--flat does not nest dotted keys", func(t *testing.T) {
			res := run(t, "config-convert", "--flat", R("properties/application.properties"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			// In flat mode, dotted keys appear as-is
			if _, ok := obj["server"]; ok {
				t.Error("flat mode should not nest keys — 'server' key should not exist")
			}
		})

		t.Run("writes output to file with -o", func(t *testing.T) {
			dir := t.TempDir()
			outFile := filepath.Join(dir, "out.json")
			res := run(t, "config-convert", "-o", outFile, R("env/basic.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			data, err := os.ReadFile(outFile)
			if err != nil {
				t.Fatalf("output file not created: %v", err)
			}
			var obj map[string]any
			if err := json.Unmarshal(data, &obj); err != nil {
				t.Fatalf("invalid JSON in output file: %v", err)
			}
		})
	})

	t.Run("properties parsing", func(t *testing.T) {
		t.Run("nests dotted keys into objects", func(t *testing.T) {
			res := run(t, "config-convert", R("properties/application.properties"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			// application.properties has server.port=8080
			server, ok := obj["server"].(map[string]any)
			if !ok {
				t.Fatalf("expected 'server' to be nested object, got: %T", obj["server"])
			}
			if server["port"] == nil {
				t.Error("expected server.port")
			}
		})

		t.Run("detects Spring profile from filename", func(t *testing.T) {
			res := run(t, "config-convert", R("properties/application-dev.properties"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			if obj["__profile__"] != "dev" {
				t.Errorf("__profile__ = %v, want 'dev'", obj["__profile__"])
			}
		})

		t.Run("-p overrides detected profile", func(t *testing.T) {
			res := run(t, "config-convert", "-p", "staging", R("properties/application-dev.properties"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var obj map[string]any
			json.Unmarshal([]byte(res.Stdout), &obj)
			if obj["__profile__"] != "staging" {
				t.Errorf("__profile__ = %v, want 'staging'", obj["__profile__"])
			}
		})
	})

	t.Run("error cases", func(t *testing.T) {
		t.Run("non-existent file → non-zero exit", func(t *testing.T) {
			res := run(t, "config-convert", "/no/such/file.env")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})
}
