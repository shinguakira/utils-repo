package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/shinguakira/js-utils-go/internal/fsutil"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		find        string
		replace     string
		prefix      string
		suffix      string
		ext         string
		caseStyle   string
		number      bool
		numberStart int
		numberPad   int
		filesOnly   bool
		dirsOnly    bool
		recursive   bool
		dryRun      bool
	)

	cmd := &cobra.Command{
		Use:           "rename <path>",
		Short:         "Bulk rename files and folders",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			opts := renameOpts{
				find: find, replace: replace, prefix: prefix, suffix: suffix,
				ext: ext, caseStyle: caseStyle, number: number,
				numberStart: numberStart, numberPad: numberPad,
				filesOnly: filesOnly, dirsOnly: dirsOnly,
				recursive: recursive, dryRun: dryRun,
			}
			return run(args[0], opts)
		},
	}
	cmd.Flags().StringVar(&find, "find", "", "Find string or /regex/ in name")
	cmd.Flags().StringVar(&replace, "replace", "", "Replacement string (supports $1 groups)")
	cmd.Flags().StringVar(&prefix, "prefix", "", "Add prefix to each name")
	cmd.Flags().StringVar(&suffix, "suffix", "", "Add suffix (before extension)")
	cmd.Flags().StringVar(&ext, "ext", "", "Replace extension")
	cmd.Flags().StringVar(&caseStyle, "case", "", "Case transform: lower|upper|kebab|snake|camel|title")
	cmd.Flags().BoolVar(&number, "number", false, "Add sequential number prefix")
	cmd.Flags().IntVar(&numberStart, "number-start", 1, "Starting number for --number")
	cmd.Flags().IntVar(&numberPad, "number-pad", 3, "Pad width for --number")
	cmd.Flags().BoolVar(&filesOnly, "files-only", false, "Only rename files")
	cmd.Flags().BoolVar(&dirsOnly, "dirs-only", false, "Only rename directories")
	cmd.Flags().BoolVarP(&recursive, "recursive", "r", false, "Recurse into subdirectories")
	cmd.Flags().BoolVarP(&dryRun, "dry-run", "n", false, "Show changes without renaming")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

type renameOpts struct {
	find, replace, prefix, suffix, ext, caseStyle string
	number                                          bool
	numberStart, numberPad                          int
	filesOnly, dirsOnly, recursive, dryRun         bool
}

type renameItem struct {
	src, dst, status string
}

// ---------------------------------------------------------------------------
// Case transforms
// ---------------------------------------------------------------------------

var wordSplitRe = regexp.MustCompile(`[\s\-_\.]+`)

func toWords(s string) []string {
	parts := wordSplitRe.Split(s, -1)
	var words []string
	for _, p := range parts {
		if p != "" {
			words = append(words, p)
		}
	}
	return words
}

func applyCase(s, style string) (string, error) {
	words := toWords(s)
	switch style {
	case "lower":
		return strings.ToLower(s), nil
	case "upper":
		return strings.ToUpper(s), nil
	case "kebab":
		lowered := make([]string, len(words))
		for i, w := range words {
			lowered[i] = strings.ToLower(w)
		}
		return strings.Join(lowered, "-"), nil
	case "snake":
		lowered := make([]string, len(words))
		for i, w := range words {
			lowered[i] = strings.ToLower(w)
		}
		return strings.Join(lowered, "_"), nil
	case "camel":
		result := make([]string, len(words))
		for i, w := range words {
			if i == 0 {
				result[i] = strings.ToLower(w)
			} else {
				if len(w) == 0 {
					continue
				}
				result[i] = strings.ToUpper(w[:1]) + strings.ToLower(w[1:])
			}
		}
		return strings.Join(result, ""), nil
	case "title":
		result := make([]string, len(words))
		for i, w := range words {
			if len(w) == 0 {
				continue
			}
			result[i] = strings.ToUpper(w[:1]) + strings.ToLower(w[1:])
		}
		return strings.Join(result, " "), nil
	default:
		return "", fmt.Errorf(`Unknown case style: %q. Use lower|upper|kebab|snake|camel|title`, style)
	}
}

// ---------------------------------------------------------------------------
// Find/replace
// ---------------------------------------------------------------------------

// goFlagsFromJS converts JS regex flags to Go RE2 prefix flags.
func goFlagsFromJS(flags string) string {
	var b strings.Builder
	if strings.ContainsRune(flags, 'i') {
		b.WriteString("(?i)")
	}
	if strings.ContainsRune(flags, 's') {
		b.WriteString("(?s)")
	}
	if strings.ContainsRune(flags, 'm') {
		b.WriteString("(?m)")
	}
	return b.String()
}

var rePattern = regexp.MustCompile(`^/(.+)/([gimsuy]*)$`)

func applyFindReplace(stem, findPat, replacePat string) (string, error) {
	if findPat == "" {
		return stem, nil
	}
	// Detect /regex/flags syntax
	m := rePattern.FindStringSubmatch(findPat)
	if m != nil {
		flags := goFlagsFromJS(m[2])
		reStr := flags + m[1]
		// Convert JS capture group $1 to Go $1 (same syntax, nothing to do)
		re, err := regexp.Compile(reStr)
		if err != nil {
			return "", fmt.Errorf("invalid regex %q: %v", findPat, err)
		}
		return re.ReplaceAllString(stem, replacePat), nil
	}
	// Literal string — escape and replace all occurrences
	escaped := regexp.QuoteMeta(findPat)
	re := regexp.MustCompile(escaped)
	return re.ReplaceAllString(stem, replacePat), nil
}

// ---------------------------------------------------------------------------
// Build new name
// ---------------------------------------------------------------------------

func buildNewName(stem, ext string, opts renameOpts, counter int) (string, error) {
	s := stem

	// 1. find / replace
	var err error
	s, err = applyFindReplace(s, opts.find, opts.replace)
	if err != nil {
		return "", err
	}

	// 2. case
	if opts.caseStyle != "" {
		s, err = applyCase(s, opts.caseStyle)
		if err != nil {
			return "", err
		}
	}

	// 3. prefix / suffix
	if opts.prefix != "" {
		s = opts.prefix + s
	}
	if opts.suffix != "" {
		s = s + opts.suffix
	}

	// 4. extension
	newExt := ext
	if opts.ext != "" {
		if !strings.HasPrefix(opts.ext, ".") {
			newExt = "." + opts.ext
		} else {
			newExt = opts.ext
		}
	}

	// 5. number prefix
	if opts.number {
		n := opts.numberStart + counter
		padded := fmt.Sprintf("%0*d", opts.numberPad, n)
		s = padded + "-" + s
	}

	return s + newExt, nil
}

// ---------------------------------------------------------------------------
// Main run
// ---------------------------------------------------------------------------

func run(input string, opts renameOpts) error {
	info, err := os.Stat(input)
	if err != nil {
		return fmt.Errorf("Path not found: %s", input)
	}

	var targets []string
	if info.IsDir() {
		targets, err = fsutil.WalkDir(input, opts.recursive, opts.filesOnly, opts.dirsOnly)
		if err != nil {
			return err
		}
	} else {
		targets = []string{input}
	}

	if len(targets) == 0 {
		output.Warn("No matching files/folders found.")
		return nil
	}

	// Sort deepest paths first
	sortDeepest(targets)

	// Build plan
	plan := make([]renameItem, 0, len(targets))
	counter := 0
	for _, src := range targets {
		base := filepath.Base(src)
		ext := filepath.Ext(base)
		stem := strings.TrimSuffix(base, ext)
		newBase, err := buildNewName(stem, ext, opts, counter)
		counter++
		if err != nil {
			return err
		}
		if newBase == base {
			plan = append(plan, renameItem{src: src, dst: src, status: "skip"})
		} else {
			plan = append(plan, renameItem{src: src, dst: filepath.Join(filepath.Dir(src), newBase), status: "rename"})
		}
	}

	// Check collisions
	dstSet := make(map[string]string)
	hasConflict := false
	for _, item := range plan {
		if item.status != "rename" {
			continue
		}
		if prev, ok := dstSet[item.dst]; ok {
			output.Error(fmt.Sprintf("Collision: %q and %q → %q", item.src, prev, item.dst))
			hasConflict = true
		} else {
			dstSet[item.dst] = item.src
		}
	}
	if hasConflict {
		output.Error("Aborting due to naming conflicts.")
		os.Exit(1)
	}

	// Print table
	rows := make([][]string, len(plan))
	for i, item := range plan {
		rows[i] = []string{filepath.Base(item.src), filepath.Base(item.dst), item.status}
	}
	output.PrintTable([]string{"Old Name", "New Name", "Status"}, rows)

	if opts.dryRun {
		count := 0
		for _, p := range plan {
			if p.status == "rename" {
				count++
			}
		}
		output.Info(fmt.Sprintf("Dry run — no files changed. %d would be renamed.", count))
		return nil
	}

	// Execute renames
	renamed := 0
	for _, item := range plan {
		if item.status != "rename" {
			continue
		}
		// On Windows, os.Rename fails if dst exists (case-insensitive FS can have same-name renames)
		// Check if src == dst modulo case
		if err := os.Rename(item.src, item.dst); err != nil {
			output.Error(fmt.Sprintf("Failed to rename %q: %v", item.src, err))
		} else {
			renamed++
		}
	}
	output.Success(fmt.Sprintf("Renamed %d item(s).", renamed))
	return nil
}

func sortDeepest(paths []string) {
	// Sort by descending number of path separators
	n := len(paths)
	for i := 0; i < n-1; i++ {
		for j := i + 1; j < n; j++ {
			di := strings.Count(paths[i], string(filepath.Separator))
			dj := strings.Count(paths[j], string(filepath.Separator))
			if dj > di {
				paths[i], paths[j] = paths[j], paths[i]
			}
		}
	}
}
