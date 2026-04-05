package integration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCsvJson(t *testing.T) {
	t.Run("CSV to JSON", func(t *testing.T) {
		t.Run("converts basic CSV to JSON array", func(t *testing.T) {
			res := run(t, "csv-json", R("csv/simple.csv"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result []map[string]any
			if err := json.Unmarshal([]byte(res.Stdout), &result); err != nil {
				t.Fatalf("invalid JSON: %v", err)
			}
			if len(result) != 3 {
				t.Errorf("got %d records, want 3", len(result))
			}
			if result[0]["name"] != "Alice" {
				t.Errorf("name = %v", result[0]["name"])
			}
			if result[0]["age"] != "30" {
				t.Errorf("age = %v (should be string without --infer)", result[0]["age"])
			}
		})

		t.Run("--infer applies type inference", func(t *testing.T) {
			res := run(t, "csv-json", "--infer", R("csv/types.csv"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result []map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			if result[0]["age"] != float64(30) {
				t.Errorf("age = %v, want 30 (number)", result[0]["age"])
			}
			if result[0]["active"] != true {
				t.Errorf("active = %v, want true (bool)", result[0]["active"])
			}
		})

		t.Run("--pretty produces formatted JSON", func(t *testing.T) {
			res := run(t, "csv-json", "--pretty", R("csv/simple.csv"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d", res.ExitCode)
			}
			if !strings.Contains(res.Stdout, "\n  ") {
				t.Error("expected indentation in pretty output")
			}
		})

		t.Run("--delimiter accepts semicolon-delimited CSV", func(t *testing.T) {
			res := run(t, "csv-json", "--delimiter", ";", R("csv/semicolon.csv"))
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			var result []map[string]any
			json.Unmarshal([]byte(res.Stdout), &result)
			if len(result) != 2 {
				t.Errorf("got %d records, want 2", len(result))
			}
			if result[0]["name"] != "Alice" {
				t.Errorf("name = %v", result[0]["name"])
			}
		})

		t.Run("writes output to file with -o", func(t *testing.T) {
			dir := t.TempDir()
			outFile := filepath.Join(dir, "out.json")
			res := run(t, "csv-json", R("csv/simple.csv"), "-o", outFile)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			data, _ := os.ReadFile(outFile)
			var result []map[string]any
			json.Unmarshal(data, &result)
			if len(result) != 3 {
				t.Errorf("got %d records in file, want 3", len(result))
			}
		})

		t.Run("missing input file → non-zero exit", func(t *testing.T) {
			res := run(t, "csv-json", "/no/such/file.csv")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
		})
	})

	t.Run("JSON to CSV", func(t *testing.T) {
		t.Run("converts JSON array to CSV with header", func(t *testing.T) {
			dir := t.TempDir()
			jsonFile := filepath.Join(dir, "data.json")
			os.WriteFile(jsonFile, []byte(`[{"name":"Alice","age":30},{"name":"Bob","age":25}]`), 0644)
			res := run(t, "csv-json", "--to-csv", jsonFile)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			lines := strings.Split(strings.TrimSpace(res.Stdout), "\n")
			if len(lines) < 3 {
				t.Errorf("expected at least 3 lines, got %d: %s", len(lines), res.Stdout)
			}
			if !strings.Contains(lines[0], "name") || !strings.Contains(lines[0], "age") {
				t.Errorf("header = %q", lines[0])
			}
			if !strings.Contains(res.Stdout, "Alice") {
				t.Error("expected Alice in output")
			}
		})

		t.Run("handles empty JSON array", func(t *testing.T) {
			dir := t.TempDir()
			jsonFile := filepath.Join(dir, "empty.json")
			csvFile := filepath.Join(dir, "empty.csv")
			os.WriteFile(jsonFile, []byte("[]"), 0644)
			res := run(t, "csv-json", "--to-csv", jsonFile, "-o", csvFile)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			data, _ := os.ReadFile(csvFile)
			if len(data) != 0 {
				t.Errorf("expected empty file, got %q", string(data))
			}
		})
	})
}
