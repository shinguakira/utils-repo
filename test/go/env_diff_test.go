package integration

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEnvDiff(t *testing.T) {
	t.Run("identical files", func(t *testing.T) {
		res := run(t, "env-diff", R("env/dev.env"), R("env/dev.env"))
		if res.ExitCode != 0 {
			t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
		}
		out := stripAnsi(res.Stdout + res.Stderr)
		if !strings.Contains(strings.ToLower(out), "identical") {
			t.Errorf("expected 'identical' in output, got: %s", out)
		}
	})

	t.Run("default table output", func(t *testing.T) {
		t.Run("shows keys only in A", func(t *testing.T) {
			res := run(t, "env-diff", R("env/dev.env"), R("env/prod.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d", res.ExitCode)
			}
			out := stripAnsi(res.Stdout)
			if !strings.Contains(out, "DEBUG") {
				t.Error("expected DEBUG (only in dev.env) in output")
			}
		})

		t.Run("shows keys only in B", func(t *testing.T) {
			res := run(t, "env-diff", R("env/dev.env"), R("env/prod.env"))
			out := stripAnsi(res.Stdout)
			if !strings.Contains(out, "APP_URL") {
				t.Error("expected APP_URL (only in prod.env) in output")
			}
		})

		t.Run("shows changed keys", func(t *testing.T) {
			res := run(t, "env-diff", R("env/dev.env"), R("env/prod.env"))
			out := stripAnsi(res.Stdout)
			if !strings.Contains(out, "DB_HOST") {
				t.Error("expected DB_HOST (changed) in output")
			}
		})

		t.Run("masks values by default", func(t *testing.T) {
			res := run(t, "env-diff", R("env/dev.env"), R("env/prod.env"))
			out := stripAnsi(res.Stdout)
			if strings.Contains(out, "dev-secret") || strings.Contains(out, "prod-secret") {
				t.Error("actual secret values should not appear in masked output")
			}
			if !strings.Contains(out, "****") {
				t.Error("expected masked value (****) in output")
			}
		})
	})

	t.Run("--values flag", func(t *testing.T) {
		t.Run("shows actual values when --values is set", func(t *testing.T) {
			res := run(t, "env-diff", "--values", R("env/dev.env"), R("env/prod.env"))
			out := stripAnsi(res.Stdout)
			if !strings.Contains(out, "localhost") {
				t.Error("expected 'localhost' in --values output")
			}
			if !strings.Contains(out, "prod-server") {
				t.Error("expected 'prod-server' in --values output")
			}
		})
	})

	t.Run("--output json", func(t *testing.T) {
		t.Run("outputs valid JSON with onlyInA/onlyInB/changed", func(t *testing.T) {
			res := run(t, "env-diff", "-o", "json", R("env/dev.env"), R("env/prod.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result struct {
				OnlyInA map[string]string            `json:"onlyInA"`
				OnlyInB map[string]string            `json:"onlyInB"`
				Changed map[string]map[string]string `json:"changed"`
			}
			if err := json.Unmarshal([]byte(res.Stdout), &result); err != nil {
				t.Fatalf("invalid JSON: %v\n%s", err, res.Stdout)
			}
			if _, ok := result.OnlyInA["DEBUG"]; !ok {
				t.Error("DEBUG should be in onlyInA")
			}
			if _, ok := result.OnlyInB["APP_URL"]; !ok {
				t.Error("APP_URL should be in onlyInB")
			}
			if _, ok := result.Changed["DB_HOST"]; !ok {
				t.Error("DB_HOST should be in changed")
			}
		})

		t.Run("json output with --values shows real values", func(t *testing.T) {
			res := run(t, "env-diff", "-o", "json", "--values", R("env/dev.env"), R("env/prod.env"))
			var result struct {
				Changed map[string]map[string]string `json:"changed"`
			}
			json.Unmarshal([]byte(res.Stdout), &result)
			if result.Changed["DB_HOST"]["a"] != "localhost" {
				t.Errorf("DB_HOST.a = %q", result.Changed["DB_HOST"]["a"])
			}
			if result.Changed["DB_HOST"]["b"] != "prod-server" {
				t.Errorf("DB_HOST.b = %q", result.Changed["DB_HOST"]["b"])
			}
		})
	})

	t.Run("--output csv", func(t *testing.T) {
		t.Run("outputs CSV with header and rows", func(t *testing.T) {
			res := run(t, "env-diff", "-o", "csv", R("env/dev.env"), R("env/prod.env"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d", res.ExitCode)
			}
			if !strings.HasPrefix(res.Stdout, "key,status,value_a,value_b") {
				t.Errorf("expected CSV header, got: %s", res.Stdout[:50])
			}
			if !strings.Contains(res.Stdout, "only_in_a") && !strings.Contains(res.Stdout, "only_in_b") {
				t.Error("expected only_in_a or only_in_b in CSV")
			}
		})
	})

	t.Run("error cases", func(t *testing.T) {
		t.Run("missing file A → non-zero exit", func(t *testing.T) {
			res := run(t, "env-diff", "/no/such/a.env", R("env/dev.env"))
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
			if !strings.Contains(res.Stderr, "Cannot read") {
				t.Errorf("expected 'Cannot read' in stderr: %s", res.Stderr)
			}
		})

		t.Run("missing file B → non-zero exit", func(t *testing.T) {
			res := run(t, "env-diff", R("env/dev.env"), "/no/such/b.env")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})
}
