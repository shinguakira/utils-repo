use colored::Colorize;

pub fn info(msg: &str) {
    eprintln!("{} {}", "[i]".cyan(), msg);
}

pub fn success(msg: &str) {
    eprintln!("{} {}", "[ok]".green(), msg);
}

pub fn warn(msg: &str) {
    eprintln!("{} {}", "[!]".yellow(), msg);
}

pub fn error(msg: &str) {
    eprintln!("{} {}", "[x]".red(), msg);
}

pub fn print_table(headers: &[&str], rows: &[Vec<String>]) {
    let ncols = headers.len();
    let mut widths: Vec<usize> = headers.iter().map(|h| h.len()).collect();
    for row in rows {
        for (i, cell) in row.iter().enumerate() {
            if i < ncols && cell.len() > widths[i] {
                widths[i] = cell.len();
            }
        }
    }

    let header_line: String = headers
        .iter()
        .enumerate()
        .map(|(i, h)| format!("{:width$}", h, width = widths[i]))
        .collect::<Vec<_>>()
        .join("  ");
    println!("{}", header_line);

    let sep: String = widths.iter().map(|&w| "-".repeat(w)).collect::<Vec<_>>().join("  ");
    println!("{}", sep);

    for row in rows {
        let line: String = row
            .iter()
            .enumerate()
            .map(|(i, cell)| {
                let w = if i < ncols { widths[i] } else { cell.len() };
                format!("{:width$}", cell, width = w)
            })
            .collect::<Vec<_>>()
            .join("  ");
        println!("{}", line);
    }
}
