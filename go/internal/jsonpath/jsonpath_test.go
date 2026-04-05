package jsonpath_test

import (
	"testing"

	"github.com/shinguakira/js-utils-go/internal/jsonpath"
)

// ---------------------------------------------------------------------------
// Get
// ---------------------------------------------------------------------------

func TestGet(t *testing.T) {
	obj := map[string]any{
		"a": map[string]any{
			"b": map[string]any{"c": 42},
		},
		"x": "flat",
	}

	t.Run("top-level key", func(t *testing.T) {
		v, ok := jsonpath.Get(obj, "x")
		if !ok || v != "flat" {
			t.Errorf("got %v %v", v, ok)
		}
	})

	t.Run("nested key", func(t *testing.T) {
		v, ok := jsonpath.Get(obj, "a.b.c")
		if !ok || v != 42 {
			t.Errorf("got %v %v", v, ok)
		}
	})

	t.Run("missing key returns false", func(t *testing.T) {
		_, ok := jsonpath.Get(obj, "a.z")
		if ok {
			t.Error("expected not found")
		}
	})

	t.Run("empty path returns full object", func(t *testing.T) {
		v, ok := jsonpath.Get(obj, "")
		if !ok {
			t.Error("expected found")
		}
		if v == nil {
			t.Error("expected non-nil")
		}
	})

	t.Run("safe on deeply missing chain", func(t *testing.T) {
		_, ok := jsonpath.Get(obj, "a.b.c.d")
		if ok {
			t.Error("expected not found for a.b.c.d")
		}
	})
}

// ---------------------------------------------------------------------------
// Set
// ---------------------------------------------------------------------------

func TestSet(t *testing.T) {
	t.Run("sets top-level key", func(t *testing.T) {
		o := map[string]any{}
		jsonpath.Set(o, "foo", "bar")
		if o["foo"] != "bar" {
			t.Errorf("o[foo] = %v", o["foo"])
		}
	})

	t.Run("creates intermediate objects", func(t *testing.T) {
		o := map[string]any{}
		jsonpath.Set(o, "a.b.c", 99)
		a := o["a"].(map[string]any)
		b := a["b"].(map[string]any)
		if b["c"] != 99 {
			t.Errorf("a.b.c = %v", b["c"])
		}
	})

	t.Run("overwrites existing value", func(t *testing.T) {
		o := map[string]any{"a": map[string]any{"b": 1}}
		jsonpath.Set(o, "a.b", 2)
		if o["a"].(map[string]any)["b"] != 2 {
			t.Error("expected overwrite")
		}
	})

	t.Run("promotes scalar collision to _value", func(t *testing.T) {
		o := map[string]any{"server": "localhost"}
		jsonpath.Set(o, "server.port", 8080)
		srv := o["server"].(map[string]any)
		if srv["_value"] != "localhost" {
			t.Errorf("_value = %v", srv["_value"])
		}
		if srv["port"] != 8080 {
			t.Errorf("port = %v", srv["port"])
		}
	})
}

// ---------------------------------------------------------------------------
// Del
// ---------------------------------------------------------------------------

func TestDel(t *testing.T) {
	t.Run("deletes top-level key", func(t *testing.T) {
		o := map[string]any{"a": 1, "b": 2}
		jsonpath.Del(o, "a")
		if _, ok := o["a"]; ok {
			t.Error("expected a to be deleted")
		}
		if o["b"] != 2 {
			t.Error("b should remain")
		}
	})

	t.Run("deletes nested key", func(t *testing.T) {
		o := map[string]any{"a": map[string]any{"b": map[string]any{"c": 3, "d": 4}}}
		jsonpath.Del(o, "a.b.c")
		ab := o["a"].(map[string]any)["b"].(map[string]any)
		if _, ok := ab["c"]; ok {
			t.Error("c should be deleted")
		}
		if ab["d"] != 4 {
			t.Error("d should remain")
		}
	})

	t.Run("safe when path does not exist", func(t *testing.T) {
		o := map[string]any{"a": 1}
		jsonpath.Del(o, "x.y.z") // should not panic
		if o["a"] != 1 {
			t.Error("a should remain")
		}
	})
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

func TestMerge(t *testing.T) {
	t.Run("deep merges objects", func(t *testing.T) {
		target := map[string]any{
			"server": map[string]any{"host": "localhost", "port": 80},
			"debug":  true,
		}
		source := map[string]any{
			"server": map[string]any{"host": "prod", "ssl": true},
		}
		result := jsonpath.Merge(target, source)
		srv := result["server"].(map[string]any)
		if srv["host"] != "prod" {
			t.Errorf("host = %v", srv["host"])
		}
		if srv["port"] != 80 {
			t.Errorf("port = %v", srv["port"])
		}
		if srv["ssl"] != true {
			t.Errorf("ssl = %v", srv["ssl"])
		}
		if result["debug"] != true {
			t.Errorf("debug = %v", result["debug"])
		}
	})

	t.Run("arrays are replaced not merged", func(t *testing.T) {
		target := map[string]any{"arr": []any{1, 2, 3}}
		source := map[string]any{"arr": []any{4, 5}}
		result := jsonpath.Merge(target, source)
		arr := result["arr"].([]any)
		if len(arr) != 2 {
			t.Errorf("array len = %d, want 2", len(arr))
		}
	})
}
