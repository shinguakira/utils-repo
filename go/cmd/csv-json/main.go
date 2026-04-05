package main

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/shinguakira/js-utils-go/internal/envparse"
	"github.com/shinguakira/js-utils-go/internal/output"
	"github.com/spf13/cobra"
)

func main() {
	var (
		outFile   string
		toCsv     bool
		delimiter string
		infer     bool
		pretty    bool
	)

	cmd := &cobra.Command{
		Use:           "csv-json <input>",
		Short:         "Bidirectional CSV ↔ JSON converter",
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			if toCsv {
				return jsonToCSV(args[0], outFile, delimiter)
			}
			return csvToJSON(args[0], outFile, delimiter, infer, pretty)
		},
	}
	cmd.Flags().StringVarP(&outFile, "output", "o", "", "Output file (default: stdout)")
	cmd.Flags().BoolVar(&toCsv, "to-csv", false, "Convert JSON → CSV (default: CSV → JSON)")
	cmd.Flags().StringVar(&delimiter, "delimiter", ",", "CSV delimiter (default: \",\")")
	cmd.Flags().BoolVar(&infer, "infer", false, "Apply type inference to CSV values")
	cmd.Flags().BoolVar(&pretty, "pretty", false, "Pretty-print JSON output")

	if err := cmd.Execute(); err != nil {
		output.Error(err.Error())
		os.Exit(1)
	}
}

func delimRune(s string) rune {
	r := []rune(s)
	if len(r) == 0 {
		return ','
	}
	return r[0]
}

// ---------------------------------------------------------------------------
// CSV → JSON
// ---------------------------------------------------------------------------

func csvToJSON(inputPath, outFile, delimiter string, infer, pretty bool) error {
	var r io.Reader
	if inputPath == "-" {
		r = os.Stdin
	} else {
		f, err := os.Open(inputPath)
		if err != nil {
			return fmt.Errorf("Cannot read: %s", inputPath)
		}
		defer f.Close()
		r = f
	}

	cr := csv.NewReader(r)
	cr.Comma = delimRune(delimiter)
	cr.LazyQuotes = true

	// Read header
	headers, err := cr.Read()
	if err != nil {
		return fmt.Errorf("Cannot read CSV header: %v", err)
	}

	var rows []map[string]any
	for {
		record, err := cr.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		row := make(map[string]any, len(headers))
		for i, h := range headers {
			val := ""
			if i < len(record) {
				val = record[i]
			}
			if infer {
				row[h] = envparse.InferType(val)
			} else {
				row[h] = val
			}
		}
		rows = append(rows, row)
	}

	var b []byte
	if pretty {
		b, err = json.MarshalIndent(rows, "", "  ")
	} else {
		b, err = json.Marshal(rows)
	}
	if err != nil {
		return err
	}
	outStr := string(b) + "\n"

	if outFile != "" {
		if err := os.WriteFile(outFile, []byte(outStr), 0644); err != nil {
			return err
		}
		output.Success(fmt.Sprintf("Wrote %d record(s) to %q", len(rows), outFile))
	} else {
		fmt.Print(outStr)
	}
	return nil
}

// ---------------------------------------------------------------------------
// JSON → CSV
// ---------------------------------------------------------------------------

func jsonToCSV(inputPath, outFile, delimiter string) error {
	var data []byte
	var err error
	if inputPath == "-" {
		data, err = io.ReadAll(os.Stdin)
	} else {
		data, err = os.ReadFile(inputPath)
	}
	if err != nil {
		return fmt.Errorf("Cannot read: %s", inputPath)
	}

	var records []map[string]any
	if err := json.Unmarshal(data, &records); err != nil {
		return fmt.Errorf("Invalid JSON: %v", err)
	}

	if len(records) == 0 {
		if outFile != "" {
			return os.WriteFile(outFile, []byte(""), 0644)
		}
		return nil
	}

	// Union of all keys (preserve insertion order from first record, then add new)
	seen := make(map[string]bool)
	var headers []string
	for _, rec := range records {
		for k := range rec {
			if !seen[k] {
				seen[k] = true
				headers = append(headers, k)
			}
		}
	}

	var w *csv.Writer
	var outF *os.File
	if outFile != "" {
		outF, err = os.Create(outFile)
		if err != nil {
			return err
		}
		defer outF.Close()
		w = csv.NewWriter(outF)
	} else {
		w = csv.NewWriter(os.Stdout)
	}
	w.Comma = delimRune(delimiter)

	w.Write(headers)
	for _, rec := range records {
		row := make([]string, len(headers))
		for i, h := range headers {
			if v, ok := rec[h]; ok {
				row[i] = fmt.Sprintf("%v", v)
			}
		}
		w.Write(row)
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return err
	}
	if outFile != "" {
		output.Success(fmt.Sprintf("Wrote %d record(s) to %q", len(records), outFile))
	}
	return nil
}

var _ = strings.TrimSpace // silence unused import
