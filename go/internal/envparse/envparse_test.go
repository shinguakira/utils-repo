package envparse_test

import (
	"testing"

	"github.com/shinguakira/js-utils-go/internal/envparse"
)

// ---------------------------------------------------------------------------
// ParseEnv
// ---------------------------------------------------------------------------

func TestParseEnv_Basic(t *testing.T) {
	text := "DB_HOST=localhost\nDB_PORT=5432\nAPP_NAME=MyApp\n"
	entries, _ := envparse.ParseEnv(text)
	if len(entries) != 3 {
		t.Fatalf("got %d entries, want 3", len(entries))
	}
	if entries[0].Key != "DB_HOST" || entries[0].Value != "localhost" {
		t.Errorf("entries[0] = %+v", entries[0])
	}
}

func TestParseEnv_Comments(t *testing.T) {
	text := "# Database config\nDB=foo\n# Port\n"
	_, comments := envparse.ParseEnv(text)
	if len(comments) != 2 {
		t.Fatalf("got %d comments, want 2", len(comments))
	}
	if comments[0] != "Database config" {
		t.Errorf("comments[0] = %q", comments[0])
	}
}

func TestParseEnv_QuotedValues(t *testing.T) {
	text := `DOUBLE="hello world"` + "\n" + `SINGLE='hi there'` + "\n"
	entries, _ := envparse.ParseEnv(text)
	if entries[0].Value != "hello world" {
		t.Errorf("double-quoted = %q", entries[0].Value)
	}
	if entries[1].Value != "hi there" {
		t.Errorf("single-quoted = %q", entries[1].Value)
	}
}

func TestParseEnv_ValueContainsEquals(t *testing.T) {
	text := "CONN=host=localhost;port=5432\n"
	entries, _ := envparse.ParseEnv(text)
	if entries[0].Value != "host=localhost;port=5432" {
		t.Errorf("value = %q", entries[0].Value)
	}
}

func TestParseEnv_SkipsBlanks(t *testing.T) {
	text := "\n\nDB=foo\n\n"
	entries, _ := envparse.ParseEnv(text)
	if len(entries) != 1 {
		t.Fatalf("got %d entries, want 1", len(entries))
	}
}

// ---------------------------------------------------------------------------
// ParseProperties
// ---------------------------------------------------------------------------

func TestParseProperties_Basic(t *testing.T) {
	text := "server.host=localhost\nserver.port=8080\n"
	entries, _, _ := envparse.ParseProperties(text, "application.properties")
	if len(entries) != 2 {
		t.Fatalf("got %d entries, want 2", len(entries))
	}
	if entries[0].Key != "server.host" {
		t.Errorf("key = %q", entries[0].Key)
	}
}

func TestParseProperties_SpringProfile(t *testing.T) {
	text := "server.host=dev\n"
	_, _, profile := envparse.ParseProperties(text, "application-dev.properties")
	if profile != "dev" {
		t.Errorf("profile = %q, want %q", profile, "dev")
	}
}

func TestParseProperties_NoProfile(t *testing.T) {
	_, _, profile := envparse.ParseProperties("k=v\n", "application.properties")
	if profile != "" {
		t.Errorf("profile = %q, want empty", profile)
	}
}

func TestParseProperties_Continuation(t *testing.T) {
	text := "key=val\\\n  ue\n"
	entries, _, _ := envparse.ParseProperties(text, "app.properties")
	if len(entries) == 0 {
		t.Fatal("no entries parsed")
	}
	if entries[0].Value != "value" {
		t.Errorf("value = %q, want %q", entries[0].Value, "value")
	}
}

// ---------------------------------------------------------------------------
// InferType
// ---------------------------------------------------------------------------

func TestInferType(t *testing.T) {
	tests := []struct {
		input string
		want  any
	}{
		{"true", true},
		{"false", false},
		{"TRUE", true},
		{"42", int64(42)},
		{"3.14", 3.14},
		{"a,b,c", []string{"a", "b", "c"}},
		{"hello", "hello"},
	}
	for _, tc := range tests {
		got := envparse.InferType(tc.input)
		switch want := tc.want.(type) {
		case []string:
			gs, ok := got.([]string)
			if !ok || len(gs) != len(want) {
				t.Errorf("InferType(%q) = %v, want %v", tc.input, got, want)
			}
		default:
			if got != tc.want {
				t.Errorf("InferType(%q) = %v (%T), want %v (%T)", tc.input, got, got, tc.want, tc.want)
			}
		}
	}
}
