#![cfg_attr(windows, windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream, UdpSocket};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use std::{env, fs, thread};

const PORTS: [u16; 4] = [47816, 47817, 47818, 47819];
const LAN_PORTS: [u16; 4] = [47826, 47827, 47828, 47829];
const IDLE_SECS: u64 = 600;
const ALIVE: &str = "/__alive";

fn main() {
    let args: Vec<String> = env::args().collect();
    let root = args
        .iter()
        .position(|a| a == "--root")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .unwrap_or_else(default_root);
    if !root.join("index.html").is_file() {
        fail(&format!("The map files were not found in {}", root.display()));
    }
    let open = !args.iter().any(|a| a == "--no-browser");
    let lan = args.iter().any(|a| a == "--lan");
    let child = args.iter().any(|a| a == "--serve");
    let (ip, ports) = if lan { (Ipv4Addr::UNSPECIFIED, LAN_PORTS) } else { (Ipv4Addr::LOCALHOST, PORTS) };
    #[cfg(unix)]
    if !child {
        return detach(&args, &ports, open, lan);
    }
    for port in ports {
        match TcpListener::bind((ip, port)) {
            Ok(listener) => return serve(listener, port, root, open, lan && !child),
            Err(_) if ours(port) => {
                if child {
                    return;
                }
                if lan {
                    phone(port);
                }
                if open {
                    browse(port);
                }
                return;
            }
            Err(_) => continue,
        }
    }
    fail(&format!("No free port for the map ({}-{}).", ports[0], ports[3]));
}

#[cfg(unix)]
fn detach(args: &[String], ports: &[u16; 4], open: bool, lan: bool) {
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    let running = || ports.iter().copied().find(|&p| ours(p));
    let port = match running() {
        Some(p) => p,
        None => {
            let Ok(exe) = env::current_exe() else { fail("The map could not find its own program file.") };
            let started = Command::new(exe)
                .args(&args[1..])
                .args(["--serve", "--no-browser"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .process_group(0)
                .spawn();
            if started.is_err() {
                fail("The map server could not be started.");
            }
            let found = (0..60).find_map(|_| {
                thread::sleep(Duration::from_millis(100));
                running()
            });
            found.unwrap_or_else(|| fail(&format!("No free port for the map ({}-{}).", ports[0], ports[3])))
        }
    };
    if lan {
        phone(port);
    }
    if open {
        browse(port);
    }
}

fn default_root() -> PathBuf {
    let dir = env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
    [dir.join("app"), dir.join("../Resources/app"), dir.join("../../../app")]
        .into_iter()
        .find(|p| p.join("index.html").is_file())
        .unwrap_or_else(|| PathBuf::from("app"))
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn serve(listener: TcpListener, port: u16, root: PathBuf, open: bool, lan: bool) {
    let last = Arc::new(AtomicU64::new(now()));
    let watch = Arc::clone(&last);
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(15));
        if now().saturating_sub(watch.load(Ordering::Relaxed)) > IDLE_SECS {
            std::process::exit(0);
        }
    });
    if lan {
        thread::spawn(move || phone(port));
    }
    if open {
        browse(port);
    }
    let root = Arc::new(root);
    for stream in listener.incoming().flatten() {
        let (root, last) = (Arc::clone(&root), Arc::clone(&last));
        thread::spawn(move || handle(stream, &root, port, lan, &last));
    }
}

fn lan_ip() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(a) if a.is_private() || a.is_link_local() => Some(a),
        _ => None,
    }
}

fn lan_host(host: &str, port: u16) -> bool {
    let Some((ip, p)) = host.rsplit_once(':') else { return false };
    p.parse::<u16>().ok() == Some(port) && ip.parse::<Ipv4Addr>().is_ok_and(|a| a.is_private() || a.is_link_local())
}

fn phone(port: u16) {
    match lan_ip() {
        Some(ip) => notify(
            &format!("On your phone, open\n\nhttp://{ip}:{port}\n\nThe phone must be on the same Wi-Fi as this computer. The map keeps running while it is open on either."),
            false,
        ),
        None => notify("This computer has no local network address. Connect it to the same Wi-Fi as your phone and start the phone mode again.", true),
    }
}

fn ours(port: u16) -> bool {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { return false };
    s.set_read_timeout(Some(Duration::from_secs(2))).ok();
    let req = format!("GET {ALIVE} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if s.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut line = String::new();
    BufReader::new(s).read_line(&mut line).is_ok() && line.starts_with("HTTP/1.1 204")
}

fn handle(stream: TcpStream, root: &Path, port: u16, lan: bool, last: &AtomicU64) {
    stream.set_read_timeout(Some(Duration::from_secs(60))).ok();
    let Ok(mut out) = stream.try_clone() else { return };
    let mut reader = BufReader::new(stream);
    let hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        let (mut close, mut host, mut tag, mut body) = (false, String::new(), String::new(), 0u64);
        loop {
            let mut h = String::new();
            if reader.read_line(&mut h).unwrap_or(0) == 0 {
                return;
            }
            let h = h.trim_end();
            if h.is_empty() {
                break;
            }
            let Some((k, v)) = h.split_once(':') else { continue };
            let v = v.trim();
            match k.trim().to_ascii_lowercase().as_str() {
                "connection" => close = v.eq_ignore_ascii_case("close"),
                "host" => host = v.to_ascii_lowercase(),
                "if-none-match" => tag = v.to_string(),
                "content-length" => body = v.parse().unwrap_or(0),
                _ => {}
            }
        }
        if body > 0 && std::io::copy(&mut reader.by_ref().take(body), &mut std::io::sink()).is_err() {
            return;
        }
        last.store(now(), Ordering::Relaxed);
        let mut parts = line.split_whitespace();
        let method = parts.next().unwrap_or("");
        let target = parts.next().unwrap_or("/");
        let head = method == "HEAD";
        let path = target.split(['?', '#']).next().unwrap_or("/");
        let sent = if !hosts.contains(&host) && !(lan && lan_host(&host, port)) {
            reply(&mut out, "403 Forbidden", "text/plain", b"Forbidden", None, head)
        } else if method != "GET" && !head {
            reply(&mut out, "405 Method Not Allowed", "text/plain", b"Method not allowed", None, false)
        } else if path == ALIVE {
            reply(&mut out, "204 No Content", "text/plain", b"", None, true)
        } else {
            match resolve(root, path).and_then(|p| fs::metadata(&p).ok().map(|m| (p, m))) {
                Some((p, meta)) => {
                    let stamp = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                    let etag = format!("\"{:x}-{:x}\"", meta.len(), stamp);
                    if tag == etag {
                        reply(&mut out, "304 Not Modified", mime(&p), b"", Some(&etag), true)
                    } else {
                        match fs::read(&p) {
                            Ok(body) => reply(&mut out, "200 OK", mime(&p), &body, Some(&etag), head),
                            Err(_) => reply(&mut out, "500 Internal Server Error", "text/plain", b"Read error", None, head),
                        }
                    }
                }
                None => reply(&mut out, "404 Not Found", "text/plain", b"Not found", None, head),
            }
        };
        if !sent || close {
            return;
        }
    }
}

fn reply(out: &mut TcpStream, status: &str, kind: &str, body: &[u8], etag: Option<&str>, empty: bool) -> bool {
    let len = if status.starts_with("204") || status.starts_with("304") { 0 } else { body.len() };
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\n"
    );
    if let Some(t) = etag {
        head.push_str(&format!("ETag: {t}\r\n"));
    }
    head.push_str("\r\n");
    if out.write_all(head.as_bytes()).is_err() {
        return false;
    }
    if !empty && len > 0 && out.write_all(body).is_err() {
        return false;
    }
    out.flush().is_ok()
}

fn resolve(root: &Path, path: &str) -> Option<PathBuf> {
    let decoded = decode(path)?;
    let rel = Path::new(decoded.trim_start_matches('/'));
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let full = root.join(rel);
    let full = if decoded.ends_with('/') || decoded.is_empty() { full.join("index.html") } else { full };
    full.is_file().then_some(full)
}

fn decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    let s = String::from_utf8(out).ok()?;
    (!s.contains('\0') && !s.contains('\\')).then_some(s)
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webp" => "image/webp",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn browse(port: u16) {
    let url = format!("http://127.0.0.1:{port}/");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("cmd").args(["/C", "start", "", &url]).creation_flags(0x0800_0000).spawn();
    }
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(&url).spawn();
}

fn fail(msg: &str) -> ! {
    notify(msg, true);
    std::process::exit(1)
}

#[cfg(windows)]
fn notify(msg: &str, error: bool) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, caption) = (wide(msg), wide("Dune Awakening Map"));
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), if error { 0x10 } else { 0x40 }) };
}

#[cfg(target_os = "macos")]
fn notify(msg: &str, error: bool) {
    let script = format!(
        "display dialog {} with title \"Dune Awakening Map\" buttons {{\"OK\"}} default button \"OK\" with icon {}",
        apple_string(msg),
        if error { "stop" } else { "note" }
    );
    let _ = Command::new("/usr/bin/osascript").args(["-e", &script]).status();
}

#[cfg(any(target_os = "macos", test))]
fn apple_string(s: &str) -> String {
    let parts: Vec<String> = s.split('\n').map(|l| format!("\"{}\"", l.replace('\\', "\\\\").replace('"', "\\\""))).collect();
    parts.join(" & return & ")
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn notify(msg: &str, _error: bool) {
    eprintln!("{msg}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apple_strings() {
        assert_eq!(apple_string("a"), "\"a\"");
        assert_eq!(apple_string("say \"hi\"\nC:\\x"), "\"say \\\"hi\\\"\" & return & \"C:\\\\x\"");
        assert_eq!(apple_string("\n"), "\"\" & return & \"\"");
    }

    #[test]
    fn lan_hosts() {
        assert!(lan_host("192.168.1.23:47826", 47826));
        assert!(lan_host("10.0.0.5:47826", 47826));
        assert!(lan_host("172.20.1.2:47826", 47826));
        assert!(!lan_host("192.168.1.23:47827", 47826));
        assert!(!lan_host("8.8.8.8:47826", 47826));
        assert!(!lan_host("evil.example:47826", 47826));
        assert!(!lan_host("192.168.1.23", 47826));
    }

    #[test]
    fn lan_mode_serves_lan_hosts_only() {
        let dir = env::temp_dir().join(format!("dune-map-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "ok").unwrap();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let root = dir.clone();
        thread::spawn(move || {
            let last = AtomicU64::new(now());
            for s in listener.incoming().flatten() {
                handle(s, &root, port, true, &last);
            }
        });
        let get = |host: &str| {
            let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            write!(s, "GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").unwrap();
            let mut line = String::new();
            BufReader::new(s).read_line(&mut line).unwrap();
            line
        };
        assert!(get(&format!("192.168.1.23:{port}")).starts_with("HTTP/1.1 200"));
        assert!(get(&format!("127.0.0.1:{port}")).starts_with("HTTP/1.1 200"));
        assert!(get(&format!("evil.example:{port}")).starts_with("HTTP/1.1 403"));
        assert!(get(&format!("203.0.113.9:{port}")).starts_with("HTTP/1.1 403"));
        fs::remove_dir_all(&dir).ok();
    }
}
