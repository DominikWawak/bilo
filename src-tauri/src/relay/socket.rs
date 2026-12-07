//! Local_Relay socket/pipe path resolution and the listener that accepts
//! Agent-side (MCP subcommand) connections (Requirement 3.1; Requirement 4
//! criteria 16, 17 — no `Listening_Network_Socket`, reachable only by the
//! same OS user on the same machine).
//!
//! Transport: `interprocess`'s `local_socket` module, which maps to a Unix
//! domain socket on Unix and a named pipe on Windows under one portable API.
//! Each accepted connection gets its own reader thread parsing NDJSON lines
//! (newline-delimited JSON). This module owns accepting connections,
//! framing lines, and writing response lines back; `relay/mod.rs` (task
//! 13.2) owns the single-consumer queue, the pending-reply map, and the
//! `relay_reply`/`relay_status` commands, and supplies the `on_request`/
//! `on_open`/`on_close` callbacks `start_listener_thread` is driven by.
//!
//! ## Unix
//! Path: `$XDG_RUNTIME_DIR/bilo/relay.sock`, falling back to
//! `$HOME/.bilo/run/relay.sock` when `XDG_RUNTIME_DIR` is unset. The parent
//! directory is created with mode `0700`. The socket itself is created with
//! mode `0600` via `interprocess`'s Unix-specific `ListenerOptionsExt::mode`
//! where the OS supports it (Linux, FreeBSD 14.3+, OpenBSD); `interprocess`
//! 2.4 returns `ErrorKind::Unsupported` from `.mode()` on every other Unix,
//! including macOS, since it implements that guarantee via an `fchmod()`
//! the OS has to honour for socket-connect authentication, and not every
//! Unix does. `bind_listener()` catches that specific error and retries
//! without `.mode()`, relying on the parent directory's owner-only `0700`
//! permissions as the access control instead — a socket file inside a
//! directory only its own user can traverse is unreachable to any other
//! user regardless of the socket file's own mode bits. A stale socket
//! (nothing listening, but the path exists) is detected by a failed
//! `connect()` and removed before binding.
//!
//! ## Windows
//! Path: `\\.\pipe\bilo-relay-<hex SID>`, where `<hex SID>` is the hex
//! encoding of the current user's Windows SID, making the pipe name unique
//! per user without needing a custom security descriptor to prevent
//! cross-user *discovery* of the name. A full user-only DACL (denying
//! connect access to all other users, including other accounts on the same
//! machine that might guess the pipe name) is NOT implemented in this pass:
//! `interprocess` exposes `security_descriptor()` on
//! `os::windows::local_socket::ListenerOptionsExt`, which takes an
//! `os::windows::security_descriptor::SecurityDescriptor`built from a raw
//! Win32 descriptor — constructing one correctly (a DACL granting only the
//! current user's SID) needs the `windows-sys` security APIs
//! (`InitializeSecurityDescriptor`, `SetSecurityDescriptorDacl`, SID
//! lookup) and is deliberately deferred rather than guessed at, since a
//! wrong descriptor is worse than the per-user-named-pipe mitigation alone.
//! This is a known, documented gap — not a silent omission — tracked for a
//! follow-up pass. The per-user pipe name is still a real mitigation: an
//! attacker needs to already know (or brute-force) another user's SID to
//! even attempt a connection, and Windows named pipes default-deny access
//! across user boundaries unless explicitly granted (the default DACL on a
//! pipe created without one applies the creating process's own token, which
//! already excludes other non-admin users in the common case) — but this is
//! not the same guarantee as an explicitly authored DACL and should not be
//! treated as equivalent.
//!
//! This module cannot be exercised end-to-end on this development machine
//! (macOS); the Windows branch is verified to be syntactically valid Rust
//! (compiles under `#[cfg(windows)]`) but not runtime-tested here.

use std::io::{BufRead, BufReader};
#[cfg(unix)]
use std::path::PathBuf;

use interprocess::local_socket::{
    traits::ListenerExt as _, GenericFilePath, ListenerOptions, ToFsName,
};

/// Resolves the Local_Relay's Unix domain socket path:
/// `$XDG_RUNTIME_DIR/bilo/relay.sock`, falling back to
/// `$HOME/.bilo/run/relay.sock`. Creates the parent directory (mode `0700`)
/// if it does not already exist.
#[cfg(unix)]
pub fn resolve_socket_path() -> std::io::Result<PathBuf> {
    use std::os::unix::fs::PermissionsExt;

    let dir = if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
        PathBuf::from(runtime_dir).join("bilo")
    } else {
        let home = std::env::var("HOME").map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "neither XDG_RUNTIME_DIR nor HOME is set; cannot resolve the Local_Relay socket path",
            )
        })?;
        PathBuf::from(home).join(".bilo").join("run")
    };

    if !dir.exists() {
        std::fs::create_dir_all(&dir)?;
    }
    // Explicit, regardless of umask: only the owner may traverse this directory.
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;

    Ok(dir.join("relay.sock"))
}

/// Resolves the Local_Relay's named-pipe path on Windows:
/// `\\.\pipe\bilo-relay-<hex SID>`, where `<hex SID>` is the hex encoding of
/// the current user's SID (so the pipe name itself does not collide across
/// users on a shared machine, and a different user cannot trivially predict
/// another user's pipe name without first knowing their SID).
#[cfg(windows)]
pub fn resolve_socket_path() -> std::io::Result<String> {
    let sid_hex = current_user_sid_hex()?;
    Ok(format!(r"\\.\pipe\bilo-relay-{sid_hex}"))
}

/// Retrieves the current process token's user SID and hex-encodes it.
/// Isolated into its own function so the raw Win32 calls stay contained and
/// auditable.
#[cfg(windows)]
fn current_user_sid_hex() -> std::io::Result<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let process: HANDLE = GetCurrentProcess();
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
            return Err(std::io::Error::last_os_error());
        }

        // First call to learn the required buffer size.
        let mut needed: u32 = 0;
        GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut needed);
        if needed == 0 {
            CloseHandle(token);
            return Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                "GetTokenInformation reported zero size for TokenUser",
            ));
        }

        let mut buffer = vec![0u8; needed as usize];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            buffer.as_mut_ptr() as *mut _,
            needed,
            &mut needed,
        );
        if ok == 0 {
            let err = std::io::Error::last_os_error();
            CloseHandle(token);
            return Err(err);
        }

        let token_user = &*(buffer.as_ptr() as *const TOKEN_USER);
        let mut sid_string_ptr: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(token_user.User.Sid, &mut sid_string_ptr) == 0 {
            let err = std::io::Error::last_os_error();
            CloseHandle(token);
            return Err(err);
        }

        // Walk the null-terminated wide string ourselves; avoids pulling in
        // an extra crate just for one conversion.
        let mut len = 0usize;
        while *sid_string_ptr.add(len) != 0 {
            len += 1;
        }
        let wide = std::slice::from_raw_parts(sid_string_ptr, len);
        let sid_text = String::from_utf16_lossy(wide);

        LocalFree(sid_string_ptr as *mut _);
        CloseHandle(token);

        // Hex-encode the textual SID (e.g. "S-1-5-21-...") so it is a safe,
        // fixed-charset pipe-name component.
        let hex = sid_text
            .as_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        Ok(hex)
    }
}

/// Returns a human-readable rendering of the resolved socket/pipe path,
/// for display in `relay_status` (Activity_Panel connection state) — not
/// used for binding, which goes through `resolve_socket_path()` directly.
#[cfg(unix)]
pub fn resolve_socket_path_display() -> std::io::Result<String> {
    resolve_socket_path().map(|p| p.display().to_string())
}

#[cfg(windows)]
pub fn resolve_socket_path_display() -> std::io::Result<String> {
    resolve_socket_path()
}

/// Attempts a connect to detect whether a socket/pipe at `path` is stale
/// (the file/name exists but nothing is listening behind it) versus live
/// (another Bilo instance is already running its relay). Returns `true`
/// when the existing entry is stale and safe to remove.
#[cfg(unix)]
fn is_stale(path: &std::path::Path) -> bool {
    if !path.exists() {
        return false;
    }
    match std::os::unix::net::UnixStream::connect(path) {
        // Something answered — a live relay is already listening. Not stale.
        Ok(_) => false,
        // Nothing is listening behind this path (ECONNREFUSED, ENOENT-ish
        // races, etc.) — treat as stale and safe to unlink.
        Err(_) => true,
    }
}

/// Binds the Local_Relay listener, performing stale-socket cleanup first on
/// Unix (named pipes on Windows do not leave a stale filesystem entry behind
/// in the same way, since the pipe namespace is managed by the kernel and
/// disappears when the last handle closes).
pub fn bind_listener() -> std::io::Result<interprocess::local_socket::Listener> {
    #[cfg(unix)]
    {
        let path = resolve_socket_path()?;
        if is_stale(&path) {
            log::warn!("bilo relay: removing stale socket at {}", path.display());
            let _ = std::fs::remove_file(&path);
        }

        let name = path
            .as_path()
            .to_fs_name::<GenericFilePath>()
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;

        // `ListenerOptionsExt::mode()` authenticates clients via the
        // socket's own write bits (an `fchmod()` before `bind()`/`listen()`)
        // but `interprocess` 2.4 documents this as only dynamically
        // supported on Linux, FreeBSD 14.3+, and OpenBSD — it returns
        // `ErrorKind::Unsupported` everywhere else, including macOS, which
        // is exactly the `Kind(Unsupported)` this module used to surface
        // unconditionally on every non-Linux Unix. Try it first since it is
        // the stronger guarantee where the OS honours it, and fall back to
        // relying on the parent directory's `0700` permissions (already
        // set by `resolve_socket_path()`) as the access control on
        // platforms that don't: a socket file inside a directory only its
        // owner can traverse is unreachable to other users regardless of
        // the socket file's own mode bits.
        use interprocess::os::unix::local_socket::ListenerOptionsExt;
        let listener = match ListenerOptions::new().name(name.borrow()).mode(0o600).create_sync() {
            Ok(listener) => listener,
            Err(e) if e.kind() == std::io::ErrorKind::Unsupported => {
                log::info!(
                    "bilo relay: socket-mode authentication is not supported on this platform; \
                     relying on the owner-only (0700) permissions of the socket's parent \
                     directory instead"
                );
                ListenerOptions::new().name(name).create_sync()?
            }
            Err(e) => return Err(e),
        };

        log::info!("bilo relay: listening on {}", path.display());
        Ok(listener)
    }

    #[cfg(windows)]
    {
        let path = resolve_socket_path()?;
        let name = path
            .as_str()
            .to_fs_name::<GenericFilePath>()
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;

        let listener = ListenerOptions::new().name(name).create_sync()?;
        log::info!("bilo relay: listening on {path}");
        // See the module doc comment: a full user-only DACL is not yet
        // attached here. Tracked as a known gap, not a silent omission.
        Ok(listener)
    }
}

/// Starts the Local_Relay listener on a dedicated OS thread (never on
/// Tauri's own event loop thread) and spawns one additional reader thread
/// per accepted connection.
///
/// Each accepted connection gets its own reader thread parsing NDJSON
/// lines into `serde_json::Value`. Every well-formed line is handed to
/// `on_request` together with a closure the caller uses to write the
/// matching NDJSON response line back on the same connection — this is
/// how `relay::submit` (task 13.2's single-consumer queue) delivers a
/// result back to the exact socket/pipe connection that asked for it,
/// and how connection bookkeeping (`relay::connection_opened` /
/// `connection_closed`) is driven from the only place that knows a
/// connection's real lifetime.
pub fn start_listener_thread<Req, Open, Close>(on_request: Req, on_open: Open, on_close: Close)
where
    Req: Fn(serde_json::Value, Box<dyn FnOnce(serde_json::Value) + Send>) + Send + Sync + 'static,
    Open: Fn() + Send + Sync + 'static,
    Close: Fn() + Send + Sync + 'static,
{
    let on_request = std::sync::Arc::new(on_request);
    let on_open = std::sync::Arc::new(on_open);
    let on_close = std::sync::Arc::new(on_close);
    std::thread::spawn(move || {
        let listener = match bind_listener() {
            Ok(listener) => listener,
            Err(err) => {
                log::error!("bilo relay: failed to bind the Local_Relay listener: {err}");
                return;
            }
        };

        for connection in listener.incoming() {
            let stream = match connection {
                Ok(stream) => stream,
                Err(err) => {
                    log::warn!("bilo relay: failed to accept a connection: {err}");
                    continue;
                }
            };

            let on_request = std::sync::Arc::clone(&on_request);
            let on_open = std::sync::Arc::clone(&on_open);
            let on_close = std::sync::Arc::clone(&on_close);
            std::thread::spawn(move || handle_connection(stream, on_request, on_open, on_close));
        }
    });
}

/// Reads NDJSON lines from one accepted connection until EOF or a read
/// error, dispatching each parsed line to `on_request` along with a
/// write-back closure, and writes every write-back response as one
/// NDJSON line back onto the same connection.
///
/// A malformed line is logged and skipped — the connection otherwise
/// behaving members of the protocol keep being read — since a single bad
/// line from a misbehaving client should not drop every in-flight request
/// on that connection.
fn handle_connection(
    stream: interprocess::local_socket::Stream,
    on_request: std::sync::Arc<
        dyn Fn(serde_json::Value, Box<dyn FnOnce(serde_json::Value) + Send>) + Send + Sync,
    >,
    on_open: std::sync::Arc<dyn Fn() + Send + Sync>,
    on_close: std::sync::Arc<dyn Fn() + Send + Sync>,
) {
    use std::io::Write;
    use interprocess::TryClone;

    on_open();

    // The same stream is used for reading and for writing responses back,
    // so the write half is shared behind a mutex: the reader thread reads
    // lines synchronously, but write-back closures run later from the
    // single consumer thread (task 13.2), on a different thread than the
    // one currently blocked in `reader.lines()`.
    let writer = match stream.try_clone() {
        Ok(clone) => std::sync::Arc::new(std::sync::Mutex::new(clone)),
        Err(err) => {
            log::error!("bilo relay: failed to clone connection for write-back: {err}");
            on_close();
            return;
        }
    };

    let reader = BufReader::new(stream);
    for line in reader.lines() {
        let line = match line {
            Ok(line) => line,
            Err(err) => {
                log::warn!("bilo relay: connection read error: {err}");
                break;
            }
        };
        if line.trim().is_empty() {
            continue;
        }
        let value = match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(value) => value,
            Err(err) => {
                log::warn!("bilo relay: malformed NDJSON line ({err}): {line}");
                continue;
            }
        };

        let writer = std::sync::Arc::clone(&writer);
        let respond: Box<dyn FnOnce(serde_json::Value) + Send> = Box::new(move |response| {
            let mut line = match serde_json::to_string(&response) {
                Ok(line) => line,
                Err(err) => {
                    log::error!("bilo relay: failed to serialise response: {err}");
                    return;
                }
            };
            line.push('\n');
            if let Ok(mut guard) = writer.lock() {
                if let Err(err) = guard.write_all(line.as_bytes()) {
                    log::warn!("bilo relay: failed to write response: {err}");
                }
            }
        });

        on_request(value, respond);
    }

    on_close();
}
