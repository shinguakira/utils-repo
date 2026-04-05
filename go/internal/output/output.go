package output

import (
	"fmt"
	"os"
	"strings"

	"github.com/fatih/color"
)

var (
	cyan   = color.New(color.FgCyan).SprintFunc()
	green  = color.New(color.FgGreen).SprintFunc()
	yellow = color.New(color.FgYellow).SprintFunc()
	red    = color.New(color.FgRed).SprintFunc()
	bold   = color.New(color.Bold).SprintFunc()
	dim    = color.New(color.Faint).SprintFunc()
)

// Info prints an informational message to stderr.
func Info(msg string) {
	fmt.Fprintln(os.Stderr, cyan("[i]")+" "+msg)
}

// Success prints a success message to stderr.
func Success(msg string) {
	fmt.Fprintln(os.Stderr, green("[ok]")+" "+msg)
}

// Warn prints a warning message to stderr.
func Warn(msg string) {
	fmt.Fprintln(os.Stderr, yellow("[!]")+" "+msg)
}

// Error prints an error message to stderr.
func Error(msg string) {
	fmt.Fprintln(os.Stderr, red("[x]")+" "+msg)
}

// Fatal prints an error message and exits with code 1.
func Fatal(msg string) {
	Error(msg)
	os.Exit(1)
}

// PrintTable prints a padded text table to stdout.
func PrintTable(headers []string, rows [][]string) {
	if len(headers) == 0 {
		return
	}
	cols := len(headers)
	widths := make([]int, cols)
	for i, h := range headers {
		widths[i] = len(h)
	}
	for _, row := range rows {
		for i := 0; i < cols && i < len(row); i++ {
			if l := len(row[i]); l > widths[i] {
				widths[i] = l
			}
		}
	}

	formatRow := func(cells []string) string {
		parts := make([]string, cols)
		for i := 0; i < cols; i++ {
			val := ""
			if i < len(cells) {
				val = cells[i]
			}
			parts[i] = val + strings.Repeat(" ", widths[i]-len(val))
		}
		return strings.Join(parts, "  ")
	}

	fmt.Println(bold(formatRow(headers)))
	sep := make([]string, cols)
	for i, w := range widths {
		sep[i] = strings.Repeat("-", w)
	}
	fmt.Println(strings.Join(sep, "  "))
	for _, row := range rows {
		fmt.Println(formatRow(row))
	}
}

// Color helpers for utilities that need direct color access.
var (
	Red    = red
	Green  = green
	Yellow = yellow
	Cyan   = cyan
	Bold   = bold
	Dim    = dim
)
