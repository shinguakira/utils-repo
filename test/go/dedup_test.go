package integration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDedup(t *testing.T) {
	t.Run("no duplicates", func(t *testing.T) {
		t.Run("reports No duplicates when all files are unique", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "a.txt"), []byte("content A"), 0644)
			os.WriteFile(filepath.Join(dir, "b.txt"), []byte("content B"), 0644)
			os.WriteFile(filepath.Join(dir, "c.txt"), []byte("content C"), 0644)

			res := run(t, "dedup", dir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "no duplicates") {
				t.Errorf("expected 'no duplicates', got: %s", out)
			}
		})
	})

	t.Run("detection", func(t *testing.T) {
		t.Run("detects two files with identical content", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "original.txt"), []byte("duplicate content"), 0644)
			os.WriteFile(filepath.Join(dir, "copy.txt"), []byte("duplicate content"), 0644)
			os.WriteFile(filepath.Join(dir, "unique.txt"), []byte("unique"), 0644)

			res := run(t, "dedup", dir)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "1 duplicate group") {
				t.Errorf("expected '1 duplicate group', got: %s", out)
			}
		})

		t.Run("detects multiple groups of duplicates", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "g1a.txt"), []byte("group 1"), 0644)
			os.WriteFile(filepath.Join(dir, "g1b.txt"), []byte("group 1"), 0644)
			os.WriteFile(filepath.Join(dir, "g2a.txt"), []byte("group 2"), 0644)
			os.WriteFile(filepath.Join(dir, "g2b.txt"), []byte("group 2"), 0644)

			res := run(t, "dedup", dir)
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "2 duplicate group") {
				t.Errorf("expected '2 duplicate groups', got: %s", out)
			}
		})
	})

	t.Run("--action delete", func(t *testing.T) {
		t.Run("deletes duplicate files keeps one", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "original.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(dir, "copy1.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(dir, "copy2.txt"), []byte("dup"), 0644)

			res := run(t, "dedup", dir, "--action", "delete")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			entries, _ := os.ReadDir(dir)
			if len(entries) != 1 {
				t.Errorf("got %d files after delete, want 1", len(entries))
			}
		})

		t.Run("--dry-run does not delete anything", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "original.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(dir, "copy.txt"), []byte("dup"), 0644)

			res := run(t, "dedup", dir, "--action", "delete", "--dry-run")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "dry run") {
				t.Errorf("expected 'dry run' in output: %s", out)
			}
			entries, _ := os.ReadDir(dir)
			if len(entries) != 2 {
				t.Errorf("dry run should not delete, got %d files", len(entries))
			}
		})
	})

	t.Run("--action move", func(t *testing.T) {
		t.Run("moves duplicates to --move-to dir", func(t *testing.T) {
			src := t.TempDir()
			dst := t.TempDir()
			os.WriteFile(filepath.Join(src, "original.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(src, "copy.txt"), []byte("dup"), 0644)

			res := run(t, "dedup", src, "--action", "move", "--move-to", dst)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			srcEntries, _ := os.ReadDir(src)
			dstEntries, _ := os.ReadDir(dst)
			if len(srcEntries) != 1 {
				t.Errorf("src should have 1 file (keeper), got %d", len(srcEntries))
			}
			if len(dstEntries) != 1 {
				t.Errorf("dst should have 1 file (duplicate), got %d", len(dstEntries))
			}
		})

		t.Run("--action move without --move-to → non-zero exit", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "a.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(dir, "b.txt"), []byte("dup"), 0644)
			res := run(t, "dedup", dir, "--action", "move")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
			if !strings.Contains(res.Stderr, "--move-to") {
				t.Errorf("stderr: %s", res.Stderr)
			}
		})
	})

	t.Run("keep strategies", func(t *testing.T) {
		t.Run("--keep last keeps most recently modified file", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "older.txt"), []byte("same"), 0644)
			time.Sleep(50 * time.Millisecond)
			os.WriteFile(filepath.Join(dir, "newer.txt"), []byte("same"), 0644)

			run(t, "dedup", dir, "--action", "delete", "--keep", "last")

			entries, _ := os.ReadDir(dir)
			if len(entries) != 1 || entries[0].Name() != "newer.txt" {
				t.Errorf("expected newer.txt to be kept, got: %v", entries)
			}
		})
	})

	t.Run("--recursive", func(t *testing.T) {
		t.Run("finds duplicates in subdirectories with -r", func(t *testing.T) {
			dir := t.TempDir()
			sub := filepath.Join(dir, "sub")
			os.MkdirAll(sub, 0755)
			os.WriteFile(filepath.Join(dir, "original.txt"), []byte("same"), 0644)
			os.WriteFile(filepath.Join(sub, "copy.txt"), []byte("same"), 0644)

			res := run(t, "dedup", dir, "-r")
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "1 duplicate group") {
				t.Errorf("expected 1 duplicate group with -r, got: %s", out)
			}
		})

		t.Run("does not cross subdirectory boundary without -r", func(t *testing.T) {
			dir := t.TempDir()
			sub := filepath.Join(dir, "sub")
			os.MkdirAll(sub, 0755)
			os.WriteFile(filepath.Join(dir, "original.txt"), []byte("same"), 0644)
			os.WriteFile(filepath.Join(sub, "copy.txt"), []byte("same"), 0644)

			res := run(t, "dedup", dir)
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "no duplicates") {
				t.Errorf("expected no duplicates without -r, got: %s", out)
			}
		})
	})

	t.Run("--output report", func(t *testing.T) {
		t.Run("writes JSON report to file", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "a.txt"), []byte("dup"), 0644)
			os.WriteFile(filepath.Join(dir, "b.txt"), []byte("dup"), 0644)
			reportFile := filepath.Join(dir, "report.json")

			res := run(t, "dedup", dir, "--output", reportFile)
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			data, err := os.ReadFile(reportFile)
			if err != nil {
				t.Fatalf("report file not created: %v", err)
			}
			var report []map[string]any
			if err := json.Unmarshal(data, &report); err != nil {
				t.Fatalf("invalid JSON report: %v", err)
			}
			if len(report) != 1 {
				t.Errorf("expected 1 group in report, got %d", len(report))
			}
			if _, ok := report[0]["hash"]; !ok {
				t.Error("report missing 'hash' field")
			}
			if _, ok := report[0]["keeper"]; !ok {
				t.Error("report missing 'keeper' field")
			}
			if _, ok := report[0]["duplicates"]; !ok {
				t.Error("report missing 'duplicates' field")
			}
		})
	})
}
