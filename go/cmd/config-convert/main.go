package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/shinguakira/js-utils-go/internal/envparse"
	"github.com/shinguakira/js-utils-go/internal/jsonpath"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		outFile  string
		flat     bool
		comments bool
		noInfer  bool
		profile  string
	)

	cmd := &cobra.Command{
		Use:           "config-convert <input>",
		Short:         "Convert .env or Java .properties files to JSON",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return run(args[0], outFile, flat, comments, noInfer, profile)
		},
	}
	cmd.Flags().StringVarP(&outFile, "output", "o", "", "Write output to file instead of stdout")
	cmd.Flags().BoolVarP(&flat, "flat", "f", false, "Flat output — do not nest dotted keys")
	cmd.Flags().BoolVarP(&comments, "comments", "c", false, "Include comments as __comments__ array")
	cmd.Flags().BoolVar(&noInfer, "no-infer", false, "Disable type inference — keep all values as strings")
	cmd.Flags().StringVarP(&profile, "profile", "p", "", "Override detected Spring profile name")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

func run(inputPath, outFile string, flat, includeComments, noInfer bool, profileOverride string) error {
	text, err := os.ReadFile(inputPath)
	if err != nil {
		return fmt.Errorf("Cannot read file: %s", inputPath)
	}

	base := strings.ToLower(filepath.Base(inputPath))
	isProperties := strings.HasSuffix(base, ".properties")

	var entries []envparse.Entry
	var cmts []string
	var detectedProfile string

	if isProperties {
		entries, cmts, detectedProfile = envparse.ParseProperties(string(text), inputPath)
	} else {
		entries, cmts = envparse.ParseEnv(string(text))
	}

	result := make(map[string]any)

	// Spring profile
	prof := profileOverride
	if prof == "" {
		prof = detectedProfile
	}
	if prof != "" {
		result["__profile__"] = prof
	}

	// Comments
	if includeComments && len(cmts) > 0 {
		result["__comments__"] = cmts
	}

	// Build entries
	for _, e := range entries {
		var typed any
		if noInfer {
			typed = e.Value
		} else {
			typed = envparse.InferType(e.Value)
		}
		if flat {
			result[e.Key] = typed
		} else {
			jsonpath.Set(result, e.Key, typed)
		}
	}

	out, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	outStr := string(out) + "\n"

	if outFile != "" {
		if err := os.WriteFile(outFile, []byte(outStr), 0644); err != nil {
			return err
		}
	} else {
		fmt.Print(outStr)
	}
	return nil
}
