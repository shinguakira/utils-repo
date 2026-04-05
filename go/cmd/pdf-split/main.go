package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
	"github.com/shinguakira/js-utils-go/internal/fsutil"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		pages     string
		perFile   int
		maxSize   string
		outputDir string
		prefix    string
	)

	cmd := &cobra.Command{
		Use:           "pdf-split <input>",
		Short:         "Split a PDF by page ranges, count, or max file size",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return run(args[0], pages, perFile, maxSize, outputDir, prefix)
		},
	}
	cmd.Flags().StringVar(&pages, "pages", "", "Comma-separated page ranges, e.g. \"1-5,6-10\"")
	cmd.Flags().IntVar(&perFile, "per-file", 0, "Split every N pages into a new file")
	cmd.Flags().StringVar(&maxSize, "max-size", "", "Maximum output file size, e.g. \"10mb\"")
	cmd.Flags().StringVarP(&outputDir, "output-dir", "o", "", "Output directory (default: same as input)")
	cmd.Flags().StringVarP(&prefix, "prefix", "p", "", "Output filename prefix (default: input basename without ext)")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

// ---------------------------------------------------------------------------
// Page range parsing
// ---------------------------------------------------------------------------

var rangeRe = regexp.MustCompile(`^(\d+)(?:-(\d+))?$`)

// parseRanges parses "1-5,6-10,11" into [[1,5],[6,10],[11,11]] (1-indexed, inclusive).
func parseRanges(s string, totalPages int) ([][2]int, error) {
	parts := strings.Split(s, ",")
	ranges := make([][2]int, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		m := rangeRe.FindStringSubmatch(part)
		if m == nil {
			return nil, fmt.Errorf("Invalid page range: %q", part)
		}
		start, _ := strconv.Atoi(m[1])
		end := start
		if m[2] != "" {
			end, _ = strconv.Atoi(m[2])
		}
		if start < 1 || end < start || end > totalPages {
			return nil, fmt.Errorf("Range %q is out of bounds (PDF has %d pages)", part, totalPages)
		}
		ranges = append(ranges, [2]int{start, end})
	}
	return ranges, nil
}

// chunkName returns the output path for chunk index (1-based) out of total chunks.
func chunkName(outDir, pfx string, index, total int) string {
	pad := 3
	if l := len(strconv.Itoa(total)); l > pad {
		pad = l
	}
	n := fmt.Sprintf("%0*d", pad, index)
	return filepath.Join(outDir, pfx+"-"+n+".pdf")
}

// ---------------------------------------------------------------------------
// Split helpers using pdfcpu
// ---------------------------------------------------------------------------

// buildPageSelection converts a slice of 1-indexed page numbers to pdfcpu
// page-selection strings. Contiguous runs are compressed to "start-end" ranges.
func buildPageSelection(pages []int) []string {
	if len(pages) == 0 {
		return nil
	}
	var sel []string
	start := pages[0]
	end := pages[0]
	for _, p := range pages[1:] {
		if p == end+1 {
			end = p
		} else {
			if start == end {
				sel = append(sel, strconv.Itoa(start))
			} else {
				sel = append(sel, strconv.Itoa(start)+"-"+strconv.Itoa(end))
			}
			start = p
			end = p
		}
	}
	if start == end {
		sel = append(sel, strconv.Itoa(start))
	} else {
		sel = append(sel, strconv.Itoa(start)+"-"+strconv.Itoa(end))
	}
	return sel
}

func conf() *model.Configuration {
	c := model.NewDefaultConfiguration()
	c.ValidationMode = model.ValidationRelaxed
	return c
}

// extractPages extracts 1-indexed pages from inputPath into outPath.
func extractPages(inputPath string, pages []int, outPath string) error {
	// pdfcpu page selection: each element is a page number string or range like "1-3".
	// We use a single range expression for contiguous pages.
	sel := buildPageSelection(pages)

	// pdfcpu ExtractPagesFile writes files named {base}_{n}.pdf into outDir.
	// Instead, we write to a temp dir and move to our desired name.
	tmpDir, err := os.MkdirTemp("", "pdfsplit-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmpDir)

	if err := api.ExtractPagesFile(inputPath, tmpDir, sel, conf()); err != nil {
		return err
	}

	// Find the single output file in tmpDir
	entries, err := os.ReadDir(tmpDir)
	if err != nil || len(entries) == 0 {
		return fmt.Errorf("pdfcpu produced no output for pages %v", pages)
	}
	tmpFile := filepath.Join(tmpDir, entries[0].Name())
	return os.Rename(tmpFile, outPath)
}

// extractPagesToBytes extracts 1-indexed pages into memory and returns the bytes.
func extractPagesToBytes(inputPath string, pages []int) ([]byte, error) {
	tmpDir, err := os.MkdirTemp("", "pdfsplit-mem-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmpDir)

	sel := buildPageSelection(pages)
	if err := api.ExtractPagesFile(inputPath, tmpDir, sel, conf()); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(tmpDir)
	if err != nil || len(entries) == 0 {
		return nil, fmt.Errorf("pdfcpu produced no output for pages %v", pages)
	}
	return os.ReadFile(filepath.Join(tmpDir, entries[0].Name()))
}

// ---------------------------------------------------------------------------
// Split modes
// ---------------------------------------------------------------------------

func splitByRanges(inputPath string, ranges [][2]int, outDir, pfx string) ([]string, error) {
	var files []string
	for i, r := range ranges {
		pages := make([]int, 0, r[1]-r[0]+1)
		for p := r[0]; p <= r[1]; p++ {
			pages = append(pages, p)
		}
		outPath := chunkName(outDir, pfx, i+1, len(ranges))
		if err := extractPages(inputPath, pages, outPath); err != nil {
			return files, fmt.Errorf("failed to write %s: %v", outPath, err)
		}
		files = append(files, outPath)
		output.Info(fmt.Sprintf("Wrote %s (pages %d–%d)", outPath, r[0], r[1]))
	}
	return files, nil
}

func splitByMaxSize(inputPath string, targetBytes int64, totalPages int, outDir, pfx string) ([]string, error) {
	var files []string
	pagePtr := 1
	chunkIndex := 0

	for pagePtr <= totalPages {
		chunkEnd := totalPages

		for {
			pages := make([]int, 0, chunkEnd-pagePtr+1)
			for p := pagePtr; p <= chunkEnd; p++ {
				pages = append(pages, p)
			}
			b, err := extractPagesToBytes(inputPath, pages)
			if err != nil {
				return files, err
			}
			if int64(len(b)) <= targetBytes || chunkEnd == pagePtr {
				if int64(len(b)) > targetBytes {
					output.Warn(fmt.Sprintf("Page %d alone (%s) exceeds target %s — emitting anyway.",
						pagePtr, formatBytes(int64(len(b))), formatBytes(targetBytes)))
				}
				chunkIndex++
				outPath := chunkName(outDir, pfx, chunkIndex, 999)
				if err := os.WriteFile(outPath, b, 0644); err != nil {
					return files, err
				}
				files = append(files, outPath)
				output.Info(fmt.Sprintf("Wrote %s (pages %d–%d, %s)", outPath, pagePtr, chunkEnd, formatBytes(int64(len(b)))))
				pagePtr = chunkEnd + 1
				break
			}
			chunkEnd--
		}
	}
	return files, nil
}

func formatBytes(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	if n < 1024*1024 {
		return fmt.Sprintf("%.1f KB", float64(n)/1024)
	}
	return fmt.Sprintf("%.2f MB", float64(n)/(1024*1024))
}

// ---------------------------------------------------------------------------
// Main run
// ---------------------------------------------------------------------------

func run(inputPath, pages string, perFile int, maxSize, outputDir, prefix string) error {
	// Validate split mode
	modes := 0
	if pages != "" {
		modes++
	}
	if perFile > 0 {
		modes++
	}
	if maxSize != "" {
		modes++
	}
	if modes == 0 {
		return fmt.Errorf("Specify one split mode: --pages, --per-file, or --max-size")
	}
	if modes > 1 {
		return fmt.Errorf("Only one split mode may be used at a time")
	}

	// Verify input
	if _, err := os.Stat(inputPath); err != nil {
		return fmt.Errorf("Cannot read file: %s", inputPath)
	}

	// Get page count
	ctx, err := api.ReadContextFile(inputPath)
	if err != nil {
		return fmt.Errorf("Cannot parse PDF: %v", err)
	}
	totalPages := ctx.PageCount
	output.Info(fmt.Sprintf("Loaded %q — %d page(s)", filepath.Base(inputPath), totalPages))

	// Output dir + prefix
	outDir := outputDir
	if outDir == "" {
		outDir = filepath.Dir(inputPath)
	}
	if err := fsutil.EnsureDir(outDir); err != nil {
		return err
	}
	pfx := prefix
	if pfx == "" {
		base := filepath.Base(inputPath)
		pfx = strings.TrimSuffix(base, filepath.Ext(base))
	}

	var files []string

	if pages != "" {
		ranges, err := parseRanges(pages, totalPages)
		if err != nil {
			return err
		}
		files, err = splitByRanges(inputPath, ranges, outDir, pfx)
		if err != nil {
			return err
		}
	} else if perFile > 0 {
		if perFile < 1 {
			return fmt.Errorf("--per-file must be >= 1")
		}
		var ranges [][2]int
		for s := 1; s <= totalPages; s += perFile {
			end := s + perFile - 1
			if end > totalPages {
				end = totalPages
			}
			ranges = append(ranges, [2]int{s, end})
		}
		files, err = splitByRanges(inputPath, ranges, outDir, pfx)
		if err != nil {
			return err
		}
	} else {
		targetBytes, err := fsutil.ParseSize(maxSize)
		if err != nil {
			return err
		}
		files, err = splitByMaxSize(inputPath, targetBytes, totalPages, outDir, pfx)
		if err != nil {
			return err
		}
	}

	output.Success(fmt.Sprintf("Done — %d file(s) written to %q", len(files), outDir))
	return nil
}
