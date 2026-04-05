use serde_json::{Map, Value};

/// Get value at dot-path (e.g. "a.b.c").
pub fn jget(obj: &Value, path: &str) -> Option<Value> {
    let mut cur = obj;
    for part in path.split('.') {
        match cur {
            Value::Object(map) => {
                cur = map.get(part)?;
            }
            _ => return None,
        }
    }
    Some(cur.clone())
}

/// Set value at dot-path, creating intermediate objects as needed.
/// If a non-object scalar exists at an intermediate key, it is promoted to
/// {"_value": <scalar>} before inserting the new nested key.
pub fn jset(obj: &mut Value, path: &str, val: Value) {
    let parts: Vec<&str> = path.split('.').collect();
    if parts.is_empty() {
        return;
    }
    let mut cur = obj;
    for part in &parts[..parts.len() - 1] {
        if !cur.is_object() {
            *cur = Value::Object(Map::new());
        }
        if let Value::Object(map) = cur {
            let entry = map
                .entry(part.to_string())
                .or_insert_with(|| Value::Object(Map::new()));
            if !entry.is_object() {
                let old = entry.clone();
                let mut promoted = Map::new();
                promoted.insert("_value".to_string(), old);
                *entry = Value::Object(promoted);
            }
            cur = map.get_mut(*part).unwrap();
        }
    }
    let last = parts[parts.len() - 1];
    if !cur.is_object() {
        *cur = Value::Object(Map::new());
    }
    if let Value::Object(map) = cur {
        map.insert(last.to_string(), val);
    }
}

/// Delete key at dot-path.
pub fn jdel(obj: &mut Value, path: &str) {
    let parts: Vec<&str> = path.split('.').collect();
    if parts.is_empty() {
        return;
    }
    let mut cur = obj;
    for part in &parts[..parts.len() - 1] {
        match cur {
            Value::Object(map) => {
                if let Some(next) = map.get_mut(*part) {
                    cur = next;
                } else {
                    return;
                }
            }
            _ => return,
        }
    }
    let last = parts[parts.len() - 1];
    if let Value::Object(map) = cur {
        map.remove(last);
    }
}

/// Deep merge: source overwrites target for scalars/arrays; objects are merged recursively.
pub fn merge(target: Value, source: Value) -> Value {
    match (target, source) {
        (Value::Object(mut t), Value::Object(s)) => {
            for (k, v) in s {
                let merged = match t.remove(&k) {
                    Some(tv) => merge(tv, v),
                    None => v,
                };
                t.insert(k, merged);
            }
            Value::Object(t)
        }
        (_, source) => source,
    }
}
