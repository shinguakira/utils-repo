use serde_json::Value;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct Entry {
    pub key: String,
    pub value: String,
}

/// Parse a .env file into entries and comments.
pub fn parse_env(text: &str) -> (Vec<Entry>, Vec<String>) {
    let mut entries = Vec::new();
    let mut comments = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            comments.push(line[1..].trim().to_string());
            continue;
        }
        if let Some(eq) = line.find('=') {
            let key = line[..eq].trim().to_string();
            let val = unquote(line[eq + 1..].trim());
            entries.push(Entry { key, value: val });
        }
    }
    (entries, comments)
}

/// Parse a .properties file into entries, comments, and detected Spring profile.
pub fn parse_properties(text: &str, filename: &str) -> (Vec<Entry>, Vec<String>, String) {
    let mut entries = Vec::new();
    let mut comments = Vec::new();
    let profile = detect_spring_profile(filename);

    let mut pending = String::new();

    for line in text.lines() {
        let trimmed_start = line.trim_start();

        if pending.is_empty() {
            if trimmed_start.is_empty() {
                continue;
            }
            if trimmed_start.starts_with('#') || trimmed_start.starts_with('!') {
                comments.push(trimmed_start[1..].trim().to_string());
                continue;
            }
        }

        let trimmed_end = line.trim_end();
        if trimmed_end.ends_with('\\') {
            let part = if pending.is_empty() {
                trimmed_start.to_string()
            } else {
                trimmed_start.to_string()
            };
            pending.push_str(&part[..part.len() - 1]);
            continue;
        }

        let full = if pending.is_empty() {
            trimmed_start.to_string()
        } else {
            let mut s = std::mem::take(&mut pending);
            s.push_str(trimmed_start);
            s
        };

        // find separator: = or :
        let sep_pos = full.chars().enumerate().find_map(|(i, c)| {
            if c == '=' || c == ':' {
                Some(i)
            } else {
                None
            }
        });
        if let Some(pos) = sep_pos {
            let key = full[..pos].trim().to_string();
            let val = full[pos + 1..].trim().to_string();
            entries.push(Entry { key, value: val });
        }
    }

    (entries, comments, profile)
}

fn detect_spring_profile(filename: &str) -> String {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    // application-{profile}.properties
    if stem.starts_with("application-") {
        let after = &stem["application-".len()..];
        if !after.is_empty() {
            return after.to_lowercase();
        }
    }
    String::new()
}

fn unquote(s: &str) -> String {
    if s.len() >= 2
        && ((s.starts_with('"') && s.ends_with('"'))
            || (s.starts_with('\'') && s.ends_with('\'')))
    {
        s[1..s.len() - 1].to_string()
    } else {
        s.to_string()
    }
}

/// Infer the JSON type for a string value (bool, int, float, array, or string).
pub fn infer_type(val: &str) -> Value {
    match val.to_lowercase().as_str() {
        "true" => return Value::Bool(true),
        "false" => return Value::Bool(false),
        _ => {}
    }
    if let Ok(n) = val.parse::<i64>() {
        return Value::Number(n.into());
    }
    if let Ok(f) = val.parse::<f64>() {
        if let Some(n) = serde_json::Number::from_f64(f) {
            return Value::Number(n);
        }
    }
    if val.contains(',') {
        let parts: Vec<Value> = val
            .split(',')
            .map(|s| Value::String(s.trim().to_string()))
            .collect();
        return Value::Array(parts);
    }
    Value::String(val.to_string())
}
