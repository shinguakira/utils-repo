package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/shinguakira/js-utils-go/internal/envparse"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		showValues bool
		outFmt     string
	)

	cmd := &cobra.Command{
		Use:           "env-diff <file-a> <file-b>",
		Short:         "Compare two .env or .properties files",
		Args:          cobra.ExactArgs(2),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return run(args[0], args[1], showValues, outFmt)
		},
	}
	cmd.Flags().BoolVar(&showValues, "values", false, "Show actual values (default: masked)")
	cmd.Flags().StringVarP(&outFmt, "output", "o", "table", "Output format: table | json | csv")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

func parseFile(path string) (map[string]string, error) {
	text, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("Cannot read: %s", path)
	}
	entries, _ := envparse.ParseEnv(string(text))
	m := make(map[string]string, len(entries))
	for _, e := range entries {
		m[e.Key] = e.Value
	}
	return m, nil
}

func maskValue(val string) string {
	if val == "" {
		return "(empty)"
	}
	if len(val) >= 2 {
		return val[:2] + "****"
	}
	return "****"
}

type diffResult struct {
	OnlyInA []string
	OnlyInB []string
	Changed []string
	Same    []string
}

func computeDiff(mapA, mapB map[string]string) diffResult {
	var res diffResult
	for k := range mapA {
		if _, ok := mapB[k]; !ok {
			res.OnlyInA = append(res.OnlyInA, k)
		} else if mapA[k] != mapB[k] {
			res.Changed = append(res.Changed, k)
		} else {
			res.Same = append(res.Same, k)
		}
	}
	for k := range mapB {
		if _, ok := mapA[k]; !ok {
			res.OnlyInB = append(res.OnlyInB, k)
		}
	}
	return res
}

func run(fileA, fileB string, showValues bool, outFmt string) error {
	mapA, err := parseFile(fileA)
	if err != nil {
		return err
	}
	mapB, err := parseFile(fileB)
	if err != nil {
		return err
	}

	res := computeDiff(mapA, mapB)

	if len(res.OnlyInA) == 0 && len(res.OnlyInB) == 0 && len(res.Changed) == 0 {
		output.Info("Files are identical (no key differences found).")
		return nil
	}

	fmtVal := func(val string) string {
		if showValues {
			return val
		}
		return maskValue(val)
	}

	switch outFmt {
	case "json":
		printJSON(mapA, mapB, res, fmtVal)
	case "csv":
		printCSV(mapA, mapB, res, fmtVal)
	default:
		printTable(mapA, mapB, res, showValues, fmtVal)
	}
	return nil
}

func printTable(mapA, mapB map[string]string, res diffResult, showValues bool, fmtVal func(string) string) {
	if len(res.OnlyInA) > 0 {
		fmt.Println(output.Red("\n— Only in file A (missing from B):"))
		for _, k := range res.OnlyInA {
			fmt.Println(output.Red("  " + k + " = " + fmtVal(mapA[k])))
		}
	}
	if len(res.OnlyInB) > 0 {
		fmt.Println(output.Green("\n+ Only in file B (missing from A):"))
		for _, k := range res.OnlyInB {
			fmt.Println(output.Green("  " + k + " = " + fmtVal(mapB[k])))
		}
	}
	if len(res.Changed) > 0 {
		fmt.Println(output.Yellow("\n~ Changed values:"))
		for _, k := range res.Changed {
			fmt.Println(output.Yellow("  " + k))
			if showValues {
				fmt.Println(output.Red("    A: " + mapA[k]))
				fmt.Println(output.Green("    B: " + mapB[k]))
			}
		}
	}
	fmt.Printf("\n%s\n", output.Dim(
		fmt.Sprintf("Same: %d key(s) | Only in A: %d | Only in B: %d | Changed: %d",
			len(res.Same), len(res.OnlyInA), len(res.OnlyInB), len(res.Changed))))
}

func printJSON(mapA, mapB map[string]string, res diffResult, fmtVal func(string) string) {
	type changedEntry struct {
		A string `json:"a"`
		B string `json:"b"`
	}
	type jsonOut struct {
		OnlyInA map[string]string         `json:"onlyInA"`
		OnlyInB map[string]string         `json:"onlyInB"`
		Changed map[string]changedEntry   `json:"changed"`
	}
	out := jsonOut{
		OnlyInA: make(map[string]string),
		OnlyInB: make(map[string]string),
		Changed: make(map[string]changedEntry),
	}
	for _, k := range res.OnlyInA {
		out.OnlyInA[k] = fmtVal(mapA[k])
	}
	for _, k := range res.OnlyInB {
		out.OnlyInB[k] = fmtVal(mapB[k])
	}
	for _, k := range res.Changed {
		out.Changed[k] = changedEntry{A: fmtVal(mapA[k]), B: fmtVal(mapB[k])}
	}
	b, _ := json.MarshalIndent(out, "", "  ")
	fmt.Println(string(b))
}

func printCSV(mapA, mapB map[string]string, res diffResult, fmtVal func(string) string) {
	fmt.Println("key,status,value_a,value_b")
	for _, k := range res.OnlyInA {
		fmt.Printf("%s,only_in_a,%s,\n", k, fmtVal(mapA[k]))
	}
	for _, k := range res.OnlyInB {
		fmt.Printf("%s,only_in_b,,%s\n", k, fmtVal(mapB[k]))
	}
	for _, k := range res.Changed {
		fmt.Printf("%s,changed,%s,%s\n", k, fmtVal(mapA[k]), fmtVal(mapB[k]))
	}
}

// Ensure strings package is used via envparse import helper
var _ = strings.TrimSpace
