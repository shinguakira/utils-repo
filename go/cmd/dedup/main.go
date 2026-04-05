package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/shinguakira/js-utils-go/internal/fsutil"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		recursive bool
		action    string
		moveTo    string
		keep      string
		minSize   string
		dryRun    bool
		outFile   string
	)

	cmd := &cobra.Command{
		Use:           "dedup <directory>",
		Short:         "Find and remove duplicate files by SHA-256 hash",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return run(args[0], recursive, action, moveTo, keep, minSize, dryRun, outFile)
		},
	}
	cmd.Flags().BoolVarP(&recursive, "recursive", "r", false, "Recurse into subdirectories")
	cmd.Flags().StringVar(&action, "action", "list", "What to do: list | delete | move")
	cmd.Flags().StringVar(&moveTo, "move-to", "", "Destination for --action move")
	cmd.Flags().StringVar(&keep, "keep", "first", "Keep strategy: first | last | shortest-path")
	cmd.Flags().StringVar(&minSize, "min-size", "", "Skip files smaller than this (e.g. 1kb)")
	cmd.Flags().BoolVarP(&dryRun, "dry-run", "n", false, "Show what would happen without doing it")
	cmd.Flags().StringVarP(&outFile, "output", "o", "", "Write JSON report to file")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

type group struct {
	Hash      string
	Keeper    string
	Dupes     []string
}

func run(dir string, recursive bool, action, moveTo, keep, minSize string, dryRun bool, outFile string) error {
	if action == "move" && moveTo == "" {
		return fmt.Errorf("--action move requires --move-to <dir>")
	}

	var minBytes int64
	if minSize != "" {
		var err error
		minBytes, err = fsutil.ParseSize(minSize)
		if err != nil {
			return err
		}
	}

	output.Info(fmt.Sprintf("Scanning %q...", dir))

	files, err := fsutil.WalkDir(dir, recursive, true, false)
	if err != nil {
		return fmt.Errorf("Cannot read directory: %s", dir)
	}

	hashMap := make(map[string][]string)
	var scanned, skipped int
	for _, f := range files {
		size, err := fsutil.FileSize(f)
		if err != nil {
			continue
		}
		if size < minBytes {
			skipped++
			continue
		}
		h, err := fsutil.HashFile(f)
		if err != nil {
			continue
		}
		hashMap[h] = append(hashMap[h], f)
		scanned++
	}

	var groups []group
	for h, paths := range hashMap {
		if len(paths) > 1 {
			keeper, err := pickKeeper(paths, keep)
			if err != nil {
				return err
			}
			dupes := make([]string, 0, len(paths)-1)
			for _, p := range paths {
				if p != keeper {
					dupes = append(dupes, p)
				}
			}
			groups = append(groups, group{Hash: h[:8], Keeper: keeper, Dupes: dupes})
		}
	}

	output.Info(fmt.Sprintf("Scanned %d file(s), skipped %d small file(s). Found %d duplicate group(s).",
		scanned, skipped, len(groups)))

	if len(groups) == 0 {
		output.Success("No duplicates found.")
		return nil
	}

	// Print summary
	var rows [][]string
	for _, g := range groups {
		rows = append(rows, []string{g.Hash, relPath(dir, g.Keeper), "keep", ""})
		for _, d := range g.Dupes {
			rows = append(rows, []string{"", relPath(dir, d), action, ""})
		}
	}
	output.PrintTable([]string{"Hash", "File", "Action", ""}, rows)

	// Execute
	if !dryRun {
		for _, g := range groups {
			for _, dup := range g.Dupes {
				switch action {
				case "delete":
					if err := os.Remove(dup); err != nil {
						output.Error(fmt.Sprintf("Failed on %q: %v", dup, err))
					}
				case "move":
					dest, err := moveFile(dup, moveTo)
					if err != nil {
						output.Error(fmt.Sprintf("Failed on %q: %v", dup, err))
					} else {
						output.Info(fmt.Sprintf("Moved %q → %q", dup, dest))
					}
				}
			}
		}
		total := 0
		for _, g := range groups {
			total += len(g.Dupes)
		}
		var verb string
		switch action {
		case "delete":
			verb = "Deleted"
		case "move":
			verb = "Moved"
		default:
			verb = "Listed"
		}
		output.Success(fmt.Sprintf("%s %d duplicate(s).", verb, total))
	} else {
		output.Info("Dry run — no files changed.")
	}

	// JSON report
	if outFile != "" {
		type reportEntry struct {
			Hash       string   `json:"hash"`
			Keeper     string   `json:"keeper"`
			Duplicates []string `json:"duplicates"`
		}
		report := make([]reportEntry, len(groups))
		for i, g := range groups {
			report[i] = reportEntry{Hash: g.Hash, Keeper: g.Keeper, Duplicates: g.Dupes}
		}
		b, _ := json.MarshalIndent(report, "", "  ")
		if err := os.WriteFile(outFile, append(b, '\n'), 0644); err != nil {
			return err
		}
		output.Success(fmt.Sprintf("Report written to %q", outFile))
	}

	return nil
}

func pickKeeper(paths []string, strategy string) (string, error) {
	switch strategy {
	case "last":
		sort.Slice(paths, func(i, j int) bool {
			si, _ := os.Stat(paths[i])
			sj, _ := os.Stat(paths[j])
			if si == nil || sj == nil {
				return false
			}
			return si.ModTime().After(sj.ModTime())
		})
		return paths[0], nil
	case "shortest-path":
		best := paths[0]
		for _, p := range paths[1:] {
			if strings.Count(p, string(os.PathSeparator)) < strings.Count(best, string(os.PathSeparator)) {
				best = p
			}
		}
		return best, nil
	default: // "first" = oldest mtime
		sort.Slice(paths, func(i, j int) bool {
			si, _ := os.Stat(paths[i])
			sj, _ := os.Stat(paths[j])
			if si == nil || sj == nil {
				return false
			}
			return si.ModTime().Before(sj.ModTime())
		})
		return paths[0], nil
	}
}

func moveFile(src, destDir string) (string, error) {
	if err := fsutil.EnsureDir(destDir); err != nil {
		return "", err
	}
	name := filepath.Base(src)
	dest := filepath.Join(destDir, name)
	for suffix := 2; ; suffix++ {
		if _, err := os.Stat(dest); os.IsNotExist(err) {
			break
		}
		ext := filepath.Ext(name)
		stem := strings.TrimSuffix(name, ext)
		dest = filepath.Join(destDir, fmt.Sprintf("%s_%d%s", stem, suffix, ext))
	}
	return dest, os.Rename(src, dest)
}

func relPath(base, target string) string {
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return target
	}
	return rel
}
