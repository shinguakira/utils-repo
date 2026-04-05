package integration

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRename(t *testing.T) {
	t.Run("find/replace", func(t *testing.T) {
		t.Run("literal find/replace renames matching files", func(t *testing.T) {
			dir := setupRenameDir(t)
			res := run(t, "rename", dir, "--find", "IMG_", "--replace", "photo-", "--files-only")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			if _, err := os.Stat(filepath.Join(dir, "photo-001.txt")); err != nil {
				t.Error("photo-001.txt should exist")
			}
			if _, err := os.Stat(filepath.Join(dir, "IMG_001.txt")); err == nil {
				t.Error("IMG_001.txt should not exist after rename")
			}
		})

		t.Run("regex find/replace with capture group", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", `/IMG_(\d+)/`, "--replace", "shot-$1", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "shot-001.txt")); err != nil {
				t.Error("shot-001.txt should exist")
			}
		})

		t.Run("find without replace removes matched substring", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "IMG_", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "001.txt")); err != nil {
				t.Error("001.txt should exist after removing IMG_")
			}
		})
	})

	t.Run("prefix/suffix", func(t *testing.T) {
		t.Run("adds prefix to all files", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--prefix", "2024_", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "2024_IMG_001.txt")); err != nil {
				t.Error("2024_IMG_001.txt should exist")
			}
		})

		t.Run("adds suffix before extension", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--suffix", "_bak", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "IMG_001_bak.txt")); err != nil {
				t.Error("IMG_001_bak.txt should exist")
			}
			if _, err := os.Stat(filepath.Join(dir, "IMG_001.txt")); err == nil {
				t.Error("IMG_001.txt should not exist after suffix rename")
			}
		})
	})

	t.Run("extension replacement", func(t *testing.T) {
		t.Run("replaces extension with --ext", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "IMG_001", "--replace", "IMG_001", "--ext", ".md", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "IMG_001.md")); err != nil {
				t.Error("IMG_001.md should exist")
			}
			if _, err := os.Stat(filepath.Join(dir, "IMG_001.txt")); err == nil {
				t.Error("IMG_001.txt should not exist after extension change")
			}
		})

		t.Run("ext without leading dot is accepted", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "IMG_002", "--replace", "IMG_002", "--ext", "log", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "IMG_002.log")); err != nil {
				t.Error("IMG_002.log should exist")
			}
		})
	})

	t.Run("case transforms", func(t *testing.T) {
		t.Run("--case lower lowercases names", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "Hello_World", "--replace", "Hello_World", "--case", "lower", "--files-only")
			// Use ReadDir to verify actual directory entry (Windows NTFS is case-insensitive)
			entries, _ := os.ReadDir(dir)
			found := false
			for _, e := range entries {
				if e.Name() == "hello_world.txt" {
					found = true
				}
			}
			if !found {
				t.Error("hello_world.txt should appear in directory listing")
			}
		})

		t.Run("--case upper uppercases names", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "old-name-file", "--replace", "old-name-file", "--case", "upper", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "OLD-NAME-FILE.txt")); err != nil {
				t.Error("OLD-NAME-FILE.txt should exist")
			}
		})

		t.Run("--case kebab converts to kebab-case", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "some_snake_case_file", "--replace", "some_snake_case_file", "--case", "kebab", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "some-snake-case-file.txt")); err != nil {
				t.Error("some-snake-case-file.txt should exist")
			}
		})

		t.Run("--case camel converts to camelCase", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "some_snake_case_file", "--replace", "some_snake_case_file", "--case", "camel", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "someSnakeCaseFile.txt")); err != nil {
				t.Error("someSnakeCaseFile.txt should exist")
			}
		})

		t.Run("--case snake converts to snake_case", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "Hello_World", "--replace", "Hello_World", "--case", "snake", "--files-only")
			// Use ReadDir (NTFS case-insensitive gotcha)
			entries, _ := os.ReadDir(dir)
			found := false
			for _, e := range entries {
				if e.Name() == "hello_world.txt" {
					found = true
				}
			}
			if !found {
				t.Error("hello_world.txt should appear in directory listing after snake transform")
			}
		})
	})

	t.Run("numbering", func(t *testing.T) {
		t.Run("--number adds sequential numeric prefix to all files", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "IMG_001.txt"), nil, 0644)
			os.WriteFile(filepath.Join(dir, "IMG_002.txt"), nil, 0644)
			os.WriteFile(filepath.Join(dir, "IMG_003.txt"), nil, 0644)

			run(t, "rename", dir, "--find", "IMG_", "--replace", "", "--number", "--files-only")

			entries, _ := os.ReadDir(dir)
			numbered := 0
			for _, e := range entries {
				name := e.Name()
				if len(name) >= 3 && name[0] >= '0' && name[0] <= '9' {
					numbered++
				}
			}
			if numbered != 3 {
				t.Errorf("expected 3 numbered files, got %d", numbered)
			}
		})

		t.Run("--number-pad and --number-start are respected", func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "IMG_001.txt"), nil, 0644)

			run(t, "rename", dir, "--find", "IMG_001", "--replace", "", "--number", "--number-start", "10", "--number-pad", "4", "--files-only")

			if _, err := os.Stat(filepath.Join(dir, "0010-.txt")); err != nil {
				t.Error("0010-.txt should exist")
			}
		})
	})

	t.Run("dry-run", func(t *testing.T) {
		t.Run("--dry-run does not rename any files", func(t *testing.T) {
			dir := setupRenameDir(t)
			res := run(t, "rename", dir, "--find", "IMG_", "--replace", "photo-", "--dry-run", "--files-only")
			if res.ExitCode != 0 {
				t.Fatalf("exit %d: %s", res.ExitCode, res.Stderr)
			}
			out := stripAnsi(res.Stdout + res.Stderr)
			if !strings.Contains(strings.ToLower(out), "dry run") {
				t.Errorf("expected 'dry run' in output: %s", out)
			}
			if _, err := os.Stat(filepath.Join(dir, "IMG_001.txt")); err != nil {
				t.Error("IMG_001.txt should still exist after dry-run")
			}
			if _, err := os.Stat(filepath.Join(dir, "photo-001.txt")); err == nil {
				t.Error("photo-001.txt should not exist after dry-run")
			}
		})
	})

	t.Run("scope flags", func(t *testing.T) {
		t.Run("--files-only does not rename subdirectory", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "sub", "--replace", "renamed_sub", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "sub")); err != nil {
				t.Error("'sub' directory should still exist")
			}
			if _, err := os.Stat(filepath.Join(dir, "renamed_sub")); err == nil {
				t.Error("'renamed_sub' should not exist")
			}
		})

		t.Run("--recursive renames files in subdirectories", func(t *testing.T) {
			dir := setupRenameDir(t)
			run(t, "rename", dir, "--find", "nested_file", "--replace", "renamed_nested", "--recursive", "--files-only")
			if _, err := os.Stat(filepath.Join(dir, "sub", "renamed_nested.txt")); err != nil {
				t.Error("renamed_nested.txt should exist in sub/")
			}
		})
	})

	t.Run("error cases", func(t *testing.T) {
		t.Run("non-existent path → non-zero exit", func(t *testing.T) {
			res := run(t, "rename", "/no/such/dir", "--find", "x", "--replace", "y")
			if res.ExitCode == 0 {
				t.Error("expected non-zero exit")
			}
			if !strings.Contains(res.Stderr, "not found") && !strings.Contains(strings.ToLower(res.Stderr), "not found") {
				t.Errorf("stderr: %s", res.Stderr)
			}
		})
	})
}
