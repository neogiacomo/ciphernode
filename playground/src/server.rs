// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! A small HTTP server on the loopback interface: the page and its assets, the repository's
//! architecture explorer (so the page can open the book), and the JSON API of `api` over one
//! shared world.
//!
//! Only this machine can connect. A web page elsewhere could still make the browser send requests
//! here, so the server answers only requests addressed to its own host and port, and takes
//! commands only as JSON. It refuses a command whose `Origin` header names another origin than its
//! own, and takes one without the header, as a program such as `curl` sends it.

use crate::{
    api::{self, Answer},
    settings::Setup,
    world::World,
};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

const HTML: &str = "text/html; charset=utf-8";
const JS: &str = "text/javascript; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";

/// The page's files: their name under `web/`, their type, and the copy built in.
const PAGE: &[(&str, &str, &str)] = &[
    ("index.html", HTML, include_str!("../web/index.html")),
    ("app.css", CSS, include_str!("../web/app.css")),
    ("theme.js", JS, include_str!("../web/theme.js")),
    ("app.js", JS, include_str!("../web/app.js")),
    ("inspector.js", JS, include_str!("../web/inspector.js")),
    ("settings.js", JS, include_str!("../web/settings.js")),
    ("tour.js", JS, include_str!("../web/tour.js")),
    ("share.js", JS, include_str!("../web/share.js")),
];
const FONT: &[u8] = include_bytes!("../../docs/explorer/fonts/openmono-regular-latin.woff2");
const FONT_BOLD: &[u8] = include_bytes!("../../docs/explorer/fonts/openmono-bold-latin.woff2");
const WORDMARK: &[u8] = include_bytes!("../../docs/explorer/fonts/opencode-wordmark.woff2");
/// The Interfold's mark, which a tab shows, pinned or not: the explorer's icon.
const ICON: &[u8] = include_bytes!("../../docs/explorer/favicon.svg");
const SVG: &str = "image/svg+xml";

/// The largest body the server reads. Commands are small, but a replay carries a whole recipe: up
/// to 10,000 changes, the largest of them a network of 24 links, about 1.4 kB each.
const MAX_BODY: usize = 16 << 20;
/// The request line and headers, on top of the body.
const MAX_HEAD: u64 = 64 << 10;

const PAGE_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; \
    form-action 'none'; frame-ancestors 'none'";

struct Shared {
    world: Mutex<World>,
    port: u16,
    explorer: PathBuf,
}

pub fn serve(listener: TcpListener, world: World) -> io::Result<()> {
    let port = listener.local_addr()?.port();
    let explorer = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/explorer");
    let shared = Arc::new(Shared {
        world: Mutex::new(world),
        port,
        explorer,
    });
    for stream in listener.incoming() {
        let Ok(stream) = stream else {
            continue;
        };
        let shared = shared.clone();
        std::thread::spawn(move || {
            if let Err(error) = handle(&shared, stream) {
                if error.kind() != io::ErrorKind::WouldBlock {
                    eprintln!("a request failed: {error}");
                }
            }
        });
    }
    Ok(())
}

struct Request {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

struct Response {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
    policy: bool,
    /// Where a redirect sends the browser.
    location: Option<&'static str>,
}

impl Response {
    fn new(status: u16, content_type: &'static str, body: impl Into<Vec<u8>>) -> Self {
        Self {
            status,
            content_type,
            body: body.into(),
            policy: false,
            location: None,
        }
    }

    fn redirect(location: &'static str) -> Self {
        Self {
            location: Some(location),
            ..Self::new(308, "text/plain; charset=utf-8", format!("see {location}"))
        }
    }

    fn error(status: u16, message: &str) -> Self {
        Answer::error(status, message).into()
    }

    fn page(content_type: &'static str, body: impl Into<Vec<u8>>) -> Self {
        Self {
            policy: true,
            ..Self::new(200, content_type, body)
        }
    }
}

impl From<Answer> for Response {
    fn from(answer: Answer) -> Self {
        Self::new(answer.status, "application/json", answer.body)
    }
}

fn handle(shared: &Shared, stream: TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut writer = stream.try_clone()?;
    let response = match read(stream)? {
        Some(Ok(request)) => route(shared, &request),
        Some(Err(response)) => response,
        None => return Ok(()),
    };
    write(&mut writer, response)
}

/// The world, for one request. A panic while another request held it leaves it poisoned, and
/// perhaps half changed: it starts again, as a new run, rather than fail every request after.
fn world(shared: &Shared) -> MutexGuard<'_, World> {
    shared.world.lock().unwrap_or_else(|poisoned| {
        let mut world = poisoned.into_inner();
        let run = world.run_id() + 1;
        *world = World::new(Setup::default(), run);
        shared.world.clear_poison();
        world
    })
}

/// A request, or the answer to one the server will not read.
fn read(stream: TcpStream) -> io::Result<Option<Result<Request, Response>>> {
    let mut reader = BufReader::new(stream.take(MAX_HEAD + MAX_BODY as u64));
    let mut line = String::new();
    if reader.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return Ok(None);
    };
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut request = Request {
        method: method.to_owned(),
        path: path.to_owned(),
        query: query.to_owned(),
        headers: Vec::new(),
        body: Vec::new(),
    };
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            request
                .headers
                .push((name.trim().to_owned(), value.trim().to_owned()));
        }
    }
    let length: usize = request
        .header("content-length")
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    if length > MAX_BODY {
        let message = format!("a request carries at most {} MiB", MAX_BODY >> 20);
        return Ok(Some(Err(Response::error(413, &message))));
    }
    request.body.resize(length, 0);
    reader.read_exact(&mut request.body)?;
    Ok(Some(Ok(request)))
}

fn write(stream: &mut TcpStream, response: Response) -> io::Result<()> {
    let reason = match response.status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        308 => "Permanent Redirect",
        409 => "Conflict",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        _ => "Error",
    };
    let mut head = format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\
         Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n",
        response.status,
        response.content_type,
        response.body.len()
    );
    if response.policy {
        head.push_str(&format!("Content-Security-Policy: {PAGE_POLICY}\r\n"));
    }
    if let Some(location) = response.location {
        head.push_str(&format!("Location: {location}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(&response.body)?;
    stream.flush()
}

/// Whether a host or origin names this server. A browser leaves out the port it does not need to
/// say, HTTP's 80.
fn ours(shared: &Shared, authority: &str) -> bool {
    let port = shared.port;
    authority == format!("127.0.0.1:{port}")
        || authority == format!("localhost:{port}")
        || (port == 80 && (authority == "127.0.0.1" || authority == "localhost"))
}

fn route(shared: &Shared, request: &Request) -> Response {
    // A name that resolves to the loopback address elsewhere still reaches us with that name.
    if !request
        .header("host")
        .is_some_and(|host| ours(shared, host))
    {
        return Response::error(403, "this server answers only at its loopback address");
    }
    match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/") => page("index.html"),
        ("GET", path)
            if PAGE
                .iter()
                .any(|(name, _, _)| path.strip_prefix('/') == Some(name)) =>
        {
            page(&path[1..])
        }
        ("GET", "/fonts/openmono-regular-latin.woff2") => Response::page("font/woff2", FONT),
        ("GET", "/fonts/openmono-bold-latin.woff2") => Response::page("font/woff2", FONT_BOLD),
        ("GET", "/fonts/opencode-wordmark.woff2") => Response::page("font/woff2", WORDMARK),
        ("GET", "/favicon.svg") => Response::new(200, SVG, ICON),
        ("GET", "/api/state" | "/api/recipe" | "/api/inspect") => {
            let mut world = world(shared);
            api::answer(&mut world, "GET", &request.path, &request.query, &[]).into()
        }
        ("POST", "/api/command") => command(shared, request),
        // The explorer's files are relative to its folder: at /explorer they would be looked for
        // at the root.
        ("GET", "/explorer") => Response::redirect("/explorer/"),
        ("GET", path) if path.starts_with("/explorer/") => {
            explorer(shared, path.strip_prefix("/explorer/").unwrap_or(path))
        }
        (_, "/api/command") => Response::error(405, "send commands with POST"),
        _ => Response::error(404, "not found"),
    }
}

/// One of the page's files.
fn page(name: &str) -> Response {
    let (_, content_type, built) = PAGE
        .iter()
        .find(|(file, _, _)| *file == name)
        .expect("a file of the page");
    Response::page(content_type, asset(name, built))
}

/// A page file. A debug build reads it from the checkout at each request, so an edit shows on the
/// next reload; a release build serves the copy it was built with.
fn asset(name: &str, built: &str) -> Vec<u8> {
    let live = cfg!(debug_assertions)
        .then(|| std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("web").join(name)).ok())
        .flatten();
    live.unwrap_or_else(|| built.as_bytes().to_vec())
}

/// Files of the architecture explorer, read from the repository.
fn explorer(shared: &Shared, file: &str) -> Response {
    let file = if file.is_empty() { "index.html" } else { file };
    let plain = |name: &str| {
        !name.is_empty()
            && !name.starts_with('.')
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    };
    let allowed = match file.split_once('/') {
        Some(("fonts", name)) => plain(name),
        Some(_) => false,
        None => plain(file),
    };
    let content_type = match Path::new(file).extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("woff2") => "font/woff2",
        Some("svg") => SVG,
        Some("txt") => "text/plain; charset=utf-8",
        _ => return Response::error(404, "not found"),
    };
    if !allowed {
        return Response::error(404, "not found");
    }
    match std::fs::read(shared.explorer.join(file)) {
        Ok(bytes) => Response::new(200, content_type, bytes),
        Err(_) => Response::error(404, "the explorer is not in this checkout"),
    }
}

fn command(shared: &Shared, request: &Request) -> Response {
    if let Some(origin) = request.header("origin") {
        let ours = origin
            .strip_prefix("http://")
            .is_some_and(|authority| ours(shared, authority));
        if !ours {
            return Response::error(403, "commands come only from the playground's own page");
        }
    }
    let json = request
        .header("content-type")
        .is_some_and(|value| value.starts_with("application/json"));
    if !json {
        return Response::error(415, "commands are JSON");
    }
    let mut world = world(shared);
    api::answer(&mut world, "POST", "/api/command", "", &request.body).into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        settings::{Link, Network},
        world::Move,
    };

    fn shared() -> Shared {
        Shared {
            world: Mutex::new(World::new(Setup::default(), 1)),
            port: 4747,
            explorer: Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/explorer"),
        }
    }

    fn request(method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Request {
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        Request {
            method: method.into(),
            path: path.into(),
            query: query.into(),
            headers: headers
                .iter()
                .map(|(name, value)| ((*name).into(), (*value).into()))
                .collect(),
            body: body.as_bytes().to_vec(),
        }
    }

    const HOST: (&str, &str) = ("Host", "127.0.0.1:4747");
    const JSON: (&str, &str) = ("Content-Type", "application/json");
    const STEP: &str = r#"{"since":0,"run":1,"command":{"op":"step","count":3}}"#;

    #[test]
    fn a_request_under_another_host_name_is_refused() {
        let shared = shared();
        let rebound = request(
            "GET",
            "/api/state",
            &[("Host", "attacker.example:4747")],
            "",
        );
        assert_eq!(route(&shared, &rebound).status, 403);
        assert_eq!(
            route(&shared, &request("GET", "/", &[HOST], "")).status,
            200
        );
    }

    #[test]
    fn on_port_80_a_browser_names_the_host_without_its_port() {
        let shared = Shared {
            port: 80,
            ..shared()
        };
        let page = request("GET", "/", &[("Host", "127.0.0.1")], "");
        assert_eq!(route(&shared, &page).status, 200);
        let other = request("GET", "/", &[("Host", "127.0.0.1:4747")], "");
        assert_eq!(route(&shared, &other).status, 403);
        let origin = ("Origin", "http://localhost");
        let command = request(
            "POST",
            "/api/command",
            &[("Host", "localhost"), JSON, origin],
            STEP,
        );
        assert_eq!(route(&shared, &command).status, 200);
    }

    #[test]
    fn a_command_from_another_origin_or_not_in_json_is_refused() {
        let shared = shared();
        let origin = ("Origin", "http://attacker.example");
        let foreign = request("POST", "/api/command", &[HOST, JSON, origin], STEP);
        assert_eq!(route(&shared, &foreign).status, 403);
        let form = ("Content-Type", "text/plain");
        assert_eq!(
            route(
                &shared,
                &request("POST", "/api/command", &[HOST, form], STEP)
            )
            .status,
            415
        );
    }

    #[test]
    fn a_command_steps_the_world_and_returns_what_it_delivered() {
        let shared = shared();
        let origin = ("Origin", "http://127.0.0.1:4747");
        let response = route(
            &shared,
            &request("POST", "/api/command", &[HOST, JSON, origin], STEP),
        );
        assert_eq!(response.status, 200);
        let reply: serde_json::Value = serde_json::from_slice(&response.body).expect("JSON");
        assert_eq!(reply["ok"], true);
        assert_eq!(reply["ran"]["steps"], 3);
        let events = reply["state"]["events"].as_array().expect("events");
        assert!(events.iter().any(|event| event["type"] == "tx"));
    }

    #[test]
    fn a_run_shared_as_its_recipe_replays_to_the_same_world() {
        let shared = shared();
        let origin = ("Origin", "http://127.0.0.1:4747");
        let post = |body: &str| {
            route(
                &shared,
                &request("POST", "/api/command", &[HOST, JSON, origin], body),
            )
        };
        post(STEP);
        post(r#"{"since":0,"run":1,"command":{"op":"crash","operator":4}}"#);
        let other = route(&shared, &request("GET", "/api/recipe?run=2", &[HOST], ""));
        assert_eq!(other.status, 409, "a page that shows another run");
        let response = route(&shared, &request("GET", "/api/recipe?run=1", &[HOST], ""));
        assert_eq!(response.status, 200);
        let recipe: serde_json::Value = serde_json::from_slice(&response.body).expect("JSON");
        let moves = serde_json::json!([
            { "op": "steps", "count": 3 },
            { "op": "crash", "operator": 4 },
        ]);
        assert_eq!(recipe["moves"], moves);
        let before = shared.world.lock().expect("the world").events().len();
        let replay = serde_json::json!({
            "since": 0,
            "run": 1,
            "command": { "op": "replay", "recipe": recipe },
        });
        assert_eq!(post(&replay.to_string()).status, 200);
        let world = shared.world.lock().expect("the world");
        assert_eq!(world.run_id(), 2);
        assert_eq!(world.events().len(), before);
    }

    #[test]
    fn a_command_from_a_page_that_shows_an_earlier_run_changes_nothing() {
        let shared = shared();
        // Another tab started over: the world is in run 2, and this page still shows run 1.
        *shared.world.lock().expect("the world") = World::new(Setup::default(), 2);
        let before = shared.world.lock().expect("the world").events().len();
        let origin = ("Origin", "http://127.0.0.1:4747");
        let body = r#"{"since":5,"run":1,"command":{"op":"crash","operator":4}}"#;
        let response = route(
            &shared,
            &request("POST", "/api/command", &[HOST, JSON, origin], body),
        );
        assert_eq!(response.status, 409);
        let reply: serde_json::Value = serde_json::from_slice(&response.body).expect("JSON");
        assert_eq!(reply["state"]["run"], 2);
        assert_eq!(
            shared.world.lock().expect("the world").events().len(),
            before
        );
    }

    #[test]
    fn the_largest_run_a_world_records_replays_through_the_server() {
        // Two dozen operators, each with a link whose numbers print long: the largest changes.
        let mut world = World::new(
            Setup {
                operators: 24,
                ..Setup::default()
            },
            1,
        );
        let links = (1..=24)
            .map(|operator| Link {
                operator,
                latency: 604_800,
                drop: 1.0 / 3.0,
                cut: true,
            })
            .collect();
        let network = Network {
            links,
            ..Network::default()
        };
        let full = loop {
            let change = Move::Network {
                network: network.clone(),
            };
            if let Err(error) = world.make(change) {
                break error;
            }
        };
        assert!(full.contains("at most 4 MiB"), "{full}");
        let shared = shared();
        *shared.world.lock().expect("the world") = world;
        let exported = route(&shared, &request("GET", "/api/recipe?run=1", &[HOST], ""));
        assert_eq!(exported.status, 200);
        let recipe: serde_json::Value = serde_json::from_slice(&exported.body).expect("JSON");
        let command = serde_json::json!({ "op": "replay", "recipe": recipe });
        let body = serde_json::json!({ "since": 0, "run": 1, "command": command }).to_string();
        assert!(body.len() <= MAX_BODY, "a replay of {} bytes", body.len());
        let origin = ("Origin", "http://127.0.0.1:4747");
        let replayed = route(
            &shared,
            &request("POST", "/api/command", &[HOST, JSON, origin], &body),
        );
        assert_eq!(replayed.status, 200);
        let world = shared.world.lock().expect("the world");
        assert_eq!(world.recipe().moves, recipe_moves(&recipe));
    }

    fn recipe_moves(recipe: &serde_json::Value) -> Vec<Move> {
        serde_json::from_value(recipe["moves"].clone()).expect("moves")
    }

    #[test]
    fn a_world_that_panicked_starts_again() {
        let shared = shared();
        std::thread::scope(|scope| {
            let held = scope.spawn(|| {
                let _world = shared.world.lock();
                panic!("a request panics while it holds the world");
            });
            assert!(held.join().is_err());
        });
        assert!(shared.world.is_poisoned());
        let response = route(&shared, &request("GET", "/api/state?run=1", &[HOST], ""));
        assert_eq!(response.status, 200);
        let state: serde_json::Value = serde_json::from_slice(&response.body).expect("JSON");
        assert_eq!(state["run"], 2);
        assert!(!shared.world.is_poisoned());
    }

    #[test]
    fn a_body_past_the_limit_gets_an_answer() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("a port");
        let address = listener.local_addr().expect("its address");
        let mut client = TcpStream::connect(address).expect("a connection");
        let head = format!(
            "POST /api/command HTTP/1.1\r\nHost: {address}\r\nContent-Length: {}\r\n\r\n",
            MAX_BODY + 1
        );
        client.write_all(head.as_bytes()).expect("the request");
        let (server, _) = listener.accept().expect("the connection");
        let read = read(server).expect("the head").expect("a request");
        assert_eq!(read.err().expect("not read").status, 413);
    }

    #[test]
    fn a_request_names_the_e3_it_asked_for() {
        let shared = shared();
        let origin = ("Origin", "http://127.0.0.1:4747");
        let body = r#"{"since":0,"run":1,"command":{"op":"request","terms":{"size":"minimum",
            "compute":300,"seed":4,"tickets":99,"dkg":10000,"compute_window":3600,
            "decryption_window":3600}}}"#;
        let response = route(
            &shared,
            &request("POST", "/api/command", &[HOST, JSON, origin], body),
        );
        assert_eq!(response.status, 200);
        let reply: serde_json::Value = serde_json::from_slice(&response.body).expect("JSON");
        // The world requests E3 1 as it starts: this one is the second.
        assert_eq!(reply["requested"], 2);
    }

    #[test]
    fn the_explorer_serves_only_its_own_files() {
        let shared = shared();
        for file in [
            "/explorer/",
            "/explorer/explorer.js",
            "/explorer/explorer.css",
        ] {
            let response = route(&shared, &request("GET", file, &[HOST], ""));
            assert_eq!(response.status, 200, "{file}");
        }
        // Its files are relative to its folder: the bare path goes to the folder.
        let bare = route(&shared, &request("GET", "/explorer", &[HOST], ""));
        assert_eq!(bare.status, 308);
        assert_eq!(bare.location, Some("/explorer/"));
        assert_eq!(explorer(&shared, "").status, 200);
        assert_eq!(
            explorer(&shared, "fonts/openmono-bold-latin.woff2").status,
            200
        );
        for escape in [
            "../Cargo.toml",
            "fonts/../../Cargo.toml",
            ".hidden.js",
            "a/b/c.js",
        ] {
            assert_eq!(explorer(&shared, escape).status, 404, "{escape}");
        }
    }

    #[test]
    fn the_page_and_the_explorer_show_the_interfold_s_mark() {
        let shared = shared();
        for path in ["/favicon.svg", "/explorer/favicon.svg"] {
            let response = route(&shared, &request("GET", path, &[HOST], ""));
            assert_eq!(response.status, 200, "{path}");
            assert_eq!(response.content_type, SVG, "{path}");
            assert_eq!(response.body, ICON, "{path}");
        }
        let explorer_page = std::fs::read_to_string(shared.explorer.join("index.html"))
            .expect("the explorer's page");
        for page in [include_str!("../web/index.html"), explorer_page.as_str()] {
            assert!(page.contains(r#"rel="icon" type="image/svg+xml""#));
        }
    }
}
