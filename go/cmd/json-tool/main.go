package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"

	"github.com/shinguakira/js-utils-go/internal/jsonpath"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var outFile string

	root := &cobra.Command{
		Use:           "json-tool",
		Short:         "Lightweight JSON manipulation tool",
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.PersistentFlags().StringVarP(&outFile, "output", "o", "", "Write output to file instead of stdout")

	root.AddCommand(mergeCmd(&outFile), getCmd(&outFile), setCmd(&outFile),
		delCmd(&outFile), keysCmd(), fmtCmd(&outFile), diffCmd())

	if err := root.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func readJSON(path string) (map[string]any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("Cannot read: %s", path)
	}
	var obj map[string]any
	if err := json.Unmarshal(data, &obj); err != nil {
		return nil, fmt.Errorf("Invalid JSON in %q: %v", path, err)
	}
	return obj, nil
}

func writeOrPrint(obj any, outFile string) error {
	b, err := json.MarshalIndent(obj, "", "  ")
	if err != nil {
		return err
	}
	out := string(b) + "\n"
	if outFile != "" {
		if err := os.WriteFile(outFile, []byte(out), 0644); err != nil {
			return err
		}
		output.Success(fmt.Sprintf("Written to %q", outFile))
	} else {
		fmt.Print(out)
	}
	return nil
}

// ---------------------------------------------------------------------------
// merge
// ---------------------------------------------------------------------------

func mergeCmd(outFile *string) *cobra.Command {
	return &cobra.Command{
		Use:   "merge <file1> <file2> [file3...]",
		Short: "Deep-merge JSON files (later files win on conflict)",
		Args:  cobra.MinimumNArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) < 2 {
				return fmt.Errorf("merge requires at least 2 files")
			}
			result, err := readJSON(args[0])
			if err != nil {
				return err
			}
			for _, f := range args[1:] {
				next, err := readJSON(f)
				if err != nil {
					return err
				}
				result = jsonpath.Merge(result, next)
			}
			return writeOrPrint(result, *outFile)
		},
	}
}

// ---------------------------------------------------------------------------
// get
// ---------------------------------------------------------------------------

func getCmd(outFile *string) *cobra.Command {
	return &cobra.Command{
		Use:   "get <file> <key-path>",
		Short: "Get a value at a dot-path",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			obj, err := readJSON(args[0])
			if err != nil {
				return err
			}
			val, ok := jsonpath.Get(obj, args[1])
			if !ok {
				return fmt.Errorf("Key not found: %q", args[1])
			}
			return writeOrPrint(val, *outFile)
		},
	}
}

// ---------------------------------------------------------------------------
// set
// ---------------------------------------------------------------------------

func setCmd(outFile *string) *cobra.Command {
	return &cobra.Command{
		Use:   "set <file> <key-path> <value>",
		Short: "Set a value at a dot-path",
		Args:  cobra.ExactArgs(3),
		RunE: func(cmd *cobra.Command, args []string) error {
			obj, err := readJSON(args[0])
			if err != nil {
				return err
			}
			rawVal := args[2]
			var parsed any
			if err := json.Unmarshal([]byte(rawVal), &parsed); err != nil {
				parsed = rawVal
			}
			jsonpath.Set(obj, args[1], parsed)
			return writeOrPrint(obj, *outFile)
		},
	}
}

// ---------------------------------------------------------------------------
// del
// ---------------------------------------------------------------------------

func delCmd(outFile *string) *cobra.Command {
	return &cobra.Command{
		Use:   "del <file> <key-path>",
		Short: "Delete a key at a dot-path",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			obj, err := readJSON(args[0])
			if err != nil {
				return err
			}
			jsonpath.Del(obj, args[1])
			return writeOrPrint(obj, *outFile)
		},
	}
}

// ---------------------------------------------------------------------------
// keys
// ---------------------------------------------------------------------------

func keysCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "keys <file> [key-path]",
		Short: "List keys (optionally at a nested path)",
		Args:  cobra.RangeArgs(1, 2),
		RunE: func(cmd *cobra.Command, args []string) error {
			obj, err := readJSON(args[0])
			if err != nil {
				return err
			}
			var target any = obj
			if len(args) == 2 {
				var ok bool
				target, ok = jsonpath.Get(obj, args[1])
				if !ok {
					return fmt.Errorf("Key not found: %q", args[1])
				}
			}
			m, ok := target.(map[string]any)
			if !ok {
				return fmt.Errorf("%q is not an object", args[1])
			}
			keys := make([]string, 0, len(m))
			for k := range m {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				fmt.Println(k)
			}
			return nil
		},
	}
}

// ---------------------------------------------------------------------------
// fmt
// ---------------------------------------------------------------------------

func fmtCmd(outFile *string) *cobra.Command {
	return &cobra.Command{
		Use:   "fmt <file>",
		Short: "Pretty-print a JSON file",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			obj, err := readJSON(args[0])
			if err != nil {
				return err
			}
			return writeOrPrint(obj, *outFile)
		},
	}
}

// ---------------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------------

func diffCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "diff <file-a> <file-b>",
		Short: "Show structural diff between two JSON files",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) < 2 {
				return fmt.Errorf("diff requires 2 files")
			}
			a, err := readJSON(args[0])
			if err != nil {
				return err
			}
			b, err := readJSON(args[1])
			if err != nil {
				return err
			}
			printDiff(a, b, "")
			return nil
		},
	}
}

func printDiff(a, b map[string]any, prefix string) {
	allKeys := make(map[string]struct{})
	for k := range a {
		allKeys[k] = struct{}{}
	}
	for k := range b {
		allKeys[k] = struct{}{}
	}
	keys := make([]string, 0, len(allKeys))
	for k := range allKeys {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	for _, key := range keys {
		path := key
		if prefix != "" {
			path = prefix + "." + key
		}
		aVal, inA := a[key]
		bVal, inB := b[key]

		if !inA {
			bJSON, _ := json.Marshal(bVal)
			fmt.Println(output.Green("+ " + path + ": " + string(bJSON)))
		} else if !inB {
			aJSON, _ := json.Marshal(aVal)
			fmt.Println(output.Red("- " + path + ": " + string(aJSON)))
		} else {
			aMap, aIsMap := aVal.(map[string]any)
			bMap, bIsMap := bVal.(map[string]any)
			if aIsMap && bIsMap {
				printDiff(aMap, bMap, path)
			} else {
				aJSON, _ := json.Marshal(aVal)
				bJSON, _ := json.Marshal(bVal)
				if string(aJSON) != string(bJSON) {
					fmt.Println(output.Yellow("~ " + path + ":"))
					fmt.Println(output.Red("    A: " + string(aJSON)))
					fmt.Println(output.Green("    B: " + string(bJSON)))
				}
			}
		}
	}
}
