package jsonpath

import "strings"

// Get returns the value at dotPath in obj, and whether it was found.
// An empty dotPath returns the entire obj.
func Get(obj map[string]any, dotPath string) (any, bool) {
	if dotPath == "" {
		return obj, true
	}
	keys := strings.Split(dotPath, ".")
	var cur any = obj
	for _, key := range keys {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur, ok = m[key]
		if !ok {
			return nil, false
		}
	}
	return cur, true
}

// Set sets the value at dotPath in obj, creating intermediate objects as needed.
// If an intermediate key already holds a non-map scalar, it is promoted to
// {"_value": scalar} (same behaviour as the JS deepSet).
func Set(obj map[string]any, dotPath string, value any) {
	keys := strings.Split(dotPath, ".")
	cur := obj
	for i := 0; i < len(keys)-1; i++ {
		key := keys[i]
		switch v := cur[key].(type) {
		case map[string]any:
			cur = v
		case nil:
			next := make(map[string]any)
			cur[key] = next
			cur = next
		default:
			// Promote scalar to {_value: old}
			next := map[string]any{"_value": v}
			cur[key] = next
			cur = next
		}
	}
	cur[keys[len(keys)-1]] = value
}

// Del removes the key at dotPath. Does nothing if the path doesn't exist.
func Del(obj map[string]any, dotPath string) {
	keys := strings.Split(dotPath, ".")
	cur := obj
	for i := 0; i < len(keys)-1; i++ {
		next, ok := cur[keys[i]].(map[string]any)
		if !ok {
			return
		}
		cur = next
	}
	delete(cur, keys[len(keys)-1])
}

// Merge deep-merges source into target and returns a new map.
// Objects are merged recursively; arrays and scalars are replaced by source.
func Merge(target, source map[string]any) map[string]any {
	out := make(map[string]any, len(target))
	for k, v := range target {
		out[k] = v
	}
	for k, sv := range source {
		if sm, ok := sv.(map[string]any); ok {
			if tm, ok := out[k].(map[string]any); ok {
				out[k] = Merge(tm, sm)
				continue
			}
		}
		out[k] = sv
	}
	return out
}
