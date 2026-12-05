//! Server-sent events, as `/api/v1/display/stream` sends them: `data:`
//! lines (one JSON event each), `id:`/`retry:`/`event:` lines, `:`
//! comments, and a blank line ending each event. Pure: fed line by line.

/// The largest event kept; a bigger one is dropped whole, never cut.
const EVENT_MAX: usize = 1 << 20;

/// Folds lines into the `data` of each event.
#[derive(Default, Debug)]
pub struct Parser {
    data: Vec<String>,
    size: usize,
    too_big: bool,
    /// The server's `retry:` hint, in milliseconds.
    pub retry_ms: Option<u64>,
}

impl Parser {
    /// One line in (without its `\n`, a trailing `\r` is ignored); the
    /// event's data out when the line ends it.
    pub fn line(&mut self, line: &str) -> Option<String> {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            let data = std::mem::take(&mut self.data);
            let too_big = std::mem::take(&mut self.too_big);
            self.size = 0;
            if data.is_empty() || too_big {
                return None;
            }
            return Some(data.join("\n"));
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "data" if !self.too_big => {
                self.size += value.len() + 1;
                if self.size > EVENT_MAX {
                    self.too_big = true;
                    self.data = Vec::new();
                } else {
                    self.data.push(value.to_string());
                }
            }
            "retry" => self.retry_ms = value.trim().parse().ok(),
            _ => {} // id, event: not used
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(p: &mut Parser, text: &str) -> Vec<String> {
        text.split('\n').filter_map(|l| p.line(l)).collect()
    }

    #[test]
    fn each_blank_line_ends_an_event() {
        let mut p = Parser::default();
        let out = feed(
            &mut p,
            "id: 1\nretry: 5000\ndata: {\"topic\":\"ping\"}\n\n:comment\n\ndata: a\ndata: b\n\n",
        );
        assert_eq!(out, vec!["{\"topic\":\"ping\"}", "a\nb"]);
        assert_eq!(p.retry_ms, Some(5000));
    }

    #[test]
    fn an_event_too_big_is_dropped_whole_and_the_next_one_still_comes() {
        let mut p = Parser::default();
        let line = format!("data: {}", "x".repeat(64 * 1024));
        for _ in 0..17 {
            assert_eq!(p.line(&line), None);
        }
        assert!(p.data.is_empty(), "nothing kept past the limit");
        assert_eq!(p.line(""), None, "dropped, not cut");
        assert_eq!(feed(&mut p, "data: ok\n\n"), vec!["ok"]);
    }

    #[test]
    fn crlf_and_no_space_after_the_colon() {
        let mut p = Parser::default();
        assert_eq!(p.line("data:x\r"), None);
        assert_eq!(p.line("\r"), Some("x".into()));
        assert_eq!(p.line(""), None);
    }
}
