package main

import (
	"fmt"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gen2brain/go-fitz"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		pages     string
		dpi       float64
		outputDir string
		prefix    string
	)

	cmd := &cobra.Command{
		Use:           "pdf-png <input.pdf>",
		Short:         "Render each PDF page as a PNG image",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return run(args[0], pages, dpi, outputDir, prefix)
		},
	}
	cmd.Flags().StringVar(&pages, "pages", "", "Page selection, e.g. \"1,3,5-8\" (default: all)")
	cmd.Flags().Float64Var(&dpi, "dpi", 150, "Render resolution in DPI")
	cmd.Flags().StringVarP(&outputDir, "output-dir", "o", "", "Output directory (default: same as input)")
	cmd.Flags().StringVarP(&prefix, "prefix", "p", "", "Output filename prefix (default: input basename without ext)")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

func run(inputPath, pages string, dpi float64, outputDir, prefix string) error {
	if _, err := os.Stat(inputPath); err != nil {
		return fmt.Errorf("cannot read file: %s", inputPath)
	}

	doc, err := fitz.New(inputPath)
	if err != nil {
		return fmt.Errorf("cannot open PDF: %v", err)
	}
	defer doc.Close()

	total := doc.NumPage()
	output.Info(fmt.Sprintf("Loaded %q — %d page(s)", filepath.Base(inputPath), total))

	selected, err := parsePageList(pages, total)
	if err != nil {
		return err
	}

	outDir := outputDir
	if outDir == "" {
		outDir = filepath.Dir(inputPath)
	}
	if err := os.MkdirAll(outDir, 0755); err != nil {
		return fmt.Errorf("cannot create output dir: %v", err)
	}

	pfx := prefix
	if pfx == "" {
		base := filepath.Base(inputPath)
		pfx = strings.TrimSuffix(base, filepath.Ext(base))
	}

	written := 0

	for _, pageNum := range selected {
		img, err := doc.ImageDPI(pageNum-1, dpi) // go-fitz uses 0-indexed pages
		if err != nil {
			img, err = doc.Image(pageNum - 1)
			if err != nil {
				return fmt.Errorf("failed to render page %d: %v", pageNum, err)
			}
		}

		outName := fmt.Sprintf("%s_%d.png", pfx, pageNum)
		outPath := filepath.Join(outDir, outName)

		f, err := os.Create(outPath)
		if err != nil {
			return fmt.Errorf("cannot create %s: %v", outPath, err)
		}
		if err := png.Encode(f, img); err != nil {
			f.Close()
			return fmt.Errorf("failed to encode PNG for page %d: %v", pageNum, err)
		}
		f.Close()

		output.Info(fmt.Sprintf("Wrote %s", outPath))
		written++
	}

	output.Success(fmt.Sprintf("Done — %d page(s) rendered to %q", written, outDir))
	return nil
}

// parsePageList parses a page selection string like "1,3,5-8" into a sorted,
// deduplicated list of 1-indexed page numbers. Returns all pages if s is empty.
func parsePageList(s string, total int) ([]int, error) {
	if s == "" {
		pages := make([]int, total)
		for i := range pages {
			pages[i] = i + 1
		}
		return pages, nil
	}

	seen := make(map[int]bool)
	for _, part := range strings.Split(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if idx := strings.Index(part, "-"); idx >= 0 {
			start, err1 := strconv.Atoi(strings.TrimSpace(part[:idx]))
			end, err2 := strconv.Atoi(strings.TrimSpace(part[idx+1:]))
			if err1 != nil || err2 != nil {
				return nil, fmt.Errorf("invalid page range: %q", part)
			}
			if start < 1 || end < start || end > total {
				return nil, fmt.Errorf("range %q out of bounds (PDF has %d pages)", part, total)
			}
			for p := start; p <= end; p++ {
				seen[p] = true
			}
		} else {
			n, err := strconv.Atoi(part)
			if err != nil {
				return nil, fmt.Errorf("invalid page number: %q", part)
			}
			if n < 1 || n > total {
				return nil, fmt.Errorf("page %d out of bounds (PDF has %d pages)", n, total)
			}
			seen[n] = true
		}
	}

	result := make([]int, 0, len(seen))
	for i := 1; i <= total; i++ {
		if seen[i] {
			result = append(result, i)
		}
	}
	return result, nil
}
