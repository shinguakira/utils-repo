package integration

import (
	"bytes"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"testing"
)

// UTILS_DIR holds the directory where compiled binaries live (set by TestMain).
var UTILS_DIR string

// RESOURCES_DIR points to the shared test fixtures in test/js/resources/.
var RESOURCES_DIR string

// testRootDir is the absolute path of this test directory.
var testRootDir string

func init() {
	_, filename, _, _ := runtime.Caller(0)
	testRootDir = filepath.Dir(filename)
	RESOURCES_DIR = filepath.Join(testRootDir, "..", "js", "resources")
}

// TestMain builds all 7 binaries into a temp dir before running tests.
func TestMain(m *testing.M) {
	binDir, err := os.MkdirTemp("", "js-utils-go-bins-")
	if err != nil {
		log.Fatalf("cannot create bin dir: %v", err)
	}
	defer os.RemoveAll(binDir)

	goRoot := filepath.Join(testRootDir, "..", "..", "go")

	tools := []string{
		"config-convert", "pdf-split", "rename", "env-diff",
		"csv-json", "dedup", "json-tool",
	}
	for _, name := range tools {
		out := filepath.Join(binDir, name)
		if runtime.GOOS == "windows" {
			out += ".exe"
		}
		// Run `go build` from inside the go/ module so relative import paths work.
		cmd := exec.Command("go", "build", "-o", out, "./cmd/"+name)
		cmd.Dir = goRoot
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			log.Fatalf("build failed for %s: %v", name, err)
		}
	}
	UTILS_DIR = binDir
	os.Exit(m.Run())
}

// RunResult holds subprocess output.
type RunResult struct {
	Stdout   string
	Stderr   string
	ExitCode int
}

// run executes a utility binary with the given args.
// NO_COLOR=1 is set so assertions work on plain text.
func run(t *testing.T, binary string, args ...string) RunResult {
	t.Helper()
	name := binary
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(UTILS_DIR, name)

	var stdout, stderr bytes.Buffer
	cmd := exec.Command(path, args...)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(), "NO_COLOR=1", "FORCE_COLOR=0")

	err := cmd.Run()
	exitCode := 0
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = 1
		}
	}
	return RunResult{
		Stdout:   stdout.String(),
		Stderr:   stderr.String(),
		ExitCode: exitCode,
	}
}

// R returns an absolute path for a resource file relative to RESOURCES_DIR.
func R(rel string) string {
	return filepath.Join(RESOURCES_DIR, rel)
}

// stripAnsi removes ANSI escape codes from a string.
func stripAnsi(s string) string {
	re := regexp.MustCompile(`\x1B\[[0-9;]*m`)
	return re.ReplaceAllString(s, "")
}

// copyDir recursively copies src to dst.
func copyDir(src, dst string) error {
	if err := os.MkdirAll(dst, 0755); err != nil {
		return err
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		s := filepath.Join(src, entry.Name())
		d := filepath.Join(dst, entry.Name())
		if entry.IsDir() {
			if err := copyDir(s, d); err != nil {
				return err
			}
		} else {
			data, err := os.ReadFile(s)
			if err != nil {
				return err
			}
			if err := os.WriteFile(d, data, 0644); err != nil {
				return err
			}
		}
	}
	return nil
}

// setupRenameDir copies resources/rename/ into a fresh t.TempDir().
func setupRenameDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := copyDir(R("rename"), dir); err != nil {
		t.Fatalf("setupRenameDir: %v", err)
	}
	return dir
}

// createTestPDF creates a minimal N-page PDF using pdfcpu's API via a helper binary.
// Since we can't import pdfcpu here (separate module), we create a minimal PDF manually.
func createTestPDF(t *testing.T, numPages int, outDir string, name string) string {
	t.Helper()
	if name == "" {
		name = "test.pdf"
	}
	outPath := filepath.Join(outDir, name)

	// Build a minimal valid multi-page PDF using raw bytes.
	// Each page is a blank page. This is sufficient for split testing.
	data := buildMinimalPDF(numPages)
	if err := os.WriteFile(outPath, data, 0644); err != nil {
		t.Fatalf("createTestPDF: %v", err)
	}
	return outPath
}

// buildMinimalPDF creates a minimal valid PDF with n blank pages.
func buildMinimalPDF(n int) []byte {
	// We build the PDF using pdfcpu via exec since this test module
	// can't import the main go/ module directly.
	// Instead, we use a known-good approach: build a simple PDF using
	// basic PDF syntax.
	var buf bytes.Buffer

	offsets := []int{}

	write := func(s string) {
		buf.WriteString(s)
	}

	write("%PDF-1.4\n")

	// Pages will be objects 3..n+2
	pageObjNums := make([]int, n)
	for i := range pageObjNums {
		pageObjNums[i] = i + 3
	}

	// Object 1: Catalog
	offsets = append(offsets, buf.Len())
	write("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

	// Object 2: Pages
	kids := ""
	for _, num := range pageObjNums {
		kids += fmt.Sprintf("%d 0 R ", num)
	}
	offsets = append(offsets, buf.Len())
	write(fmt.Sprintf("2 0 obj\n<< /Type /Pages /Kids [%s] /Count %d >>\nendobj\n", kids, n))

	// Page objects
	for i := 0; i < n; i++ {
		offsets = append(offsets, buf.Len())
		write(fmt.Sprintf("%d 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n",
			pageObjNums[i]))
	}

	// xref
	xrefOffset := buf.Len()
	totalObjs := n + 3 // catalog + pages + n pages
	write(fmt.Sprintf("xref\n0 %d\n", totalObjs))
	write("0000000000 65535 f \n")
	for _, off := range offsets {
		write(fmt.Sprintf("%010d 00000 n \n", off))
	}

	write(fmt.Sprintf("trailer\n<< /Size %d /Root 1 0 R >>\n", totalObjs))
	write(fmt.Sprintf("startxref\n%d\n%%%%EOF\n", xrefOffset))

	return buf.Bytes()
}
