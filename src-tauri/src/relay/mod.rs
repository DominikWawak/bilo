//! The Local_Relay (Requirement 3.1; design "Relay protocol"): the
//! single-consumer request queue, the pending-reply map, connection
//! bookkeeping, and the `relay_reply` / `relay_status` Tauri commands.
//!
//! `socket.rs` (task 13.1) owns accepting connections and framing NDJSON
//! lines; this module (task 13.2) owns what happens to a parsed line once
//! it exists: it is pushed onto a bounded, single-consumer queue, the
//! queue's one consumer emits a `bilo:relay-request` Tauri event carrying
//! the request to the webview, and the webview answers by calling
//! `relay_reply`, which resolves a `oneshot` the consumer is awaiting.
//! Taking exactly one request off the queue at a time — never starting a
//! second one until the first's reply has been delivered — is the
//! serialisation point the design relies on for revision identifiers to be
//! strictly monotonic without any extra coordination (R3 C16).
//!
//! The webview calling `relay_reply` resolves the `oneshot`, which lets the
//! consumer thread invoke `socket.rs`'s write-back closure for that
//! specific connection, which is how a response reaches the exact MCP
//! process that asked — not just "some" connected client.

pub mod socket;

use std::{
  collections::HashMap,
  sync::{
    atomic::{AtomicUsize, Ordering},
    mpsc::{self, Receiver, SyncSender},
    Mutex,
  },
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

/// Bound on the request queue. A client that floods requests faster than
/// the single consumer (and the webview behind it) can answer them blocks
/// on `send` rather than growing memory without limit.
const QUEUE_CAPACITY: usize = 256;

/// How long the single consumer waits for the webview to answer one request
/// before giving up on it, so one stuck request can never block every later
/// one. Kept above the MCP side's own per-call timeout for Jira-backed tools.
const REPLY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(50);

/// One line of NDJSON, MCP server -> Rust core (mirrors the TypeScript
/// `RelayRequest` in `src/features/mcp/relayProtocol.ts`, task 13.3 — the
/// mirror-check test for this type does not exist yet, so field changes
/// here are not yet caught automatically).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayRequest {
  pub v: u8,
  #[serde(rename = "requestId")]
  pub request_id: String,
  pub kind: String,
  #[serde(default)]
  pub tool: Option<String>,
  #[serde(default)]
  pub args: Option<serde_json::Value>,
  #[serde(rename = "clientName")]
  pub client_name: String,
  pub seq: u64,
}

/// One line of NDJSON, Rust core -> MCP server.
#[derive(Debug, Clone, Serialize)]
pub struct RelayResponse {
  pub v: u8,
  #[serde(rename = "requestId")]
  pub request_id: String,
  pub seq: u64,
  pub ok: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub result: Option<serde_json::Value>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub error: Option<RelayError>,
}

/// Mapped 1:1 onto JSON-RPC codes by the MCP server (`src-tauri/src/mcp`,
/// task 15.2); no message is invented on that side.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayError {
  pub code: String,
  pub message: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub data: Option<serde_json::Value>,
}

impl RelayError {
  fn internal(message: impl Into<String>) -> Self {
    Self { code: "internal".to_string(), message: message.into(), data: None }
  }
}

/// Payload of the `bilo:relay-request` Tauri event.
#[derive(Debug, Clone, Serialize)]
pub struct RelayEnvelope {
  #[serde(rename = "requestId")]
  pub request_id: String,
  pub request: RelayRequest,
}

/// Webview -> Rust core, via `invoke('relay_reply', { reply })`. Mirrors the
/// TypeScript `RelayReply`: the response's `v` and `seq` are supplied by
/// the Rust side (the webview does not know the connection's sequence
/// counter), so only `requestId` and the `ok`/`result`/`error` union travel
/// across the command boundary.
#[derive(Debug, Clone, Deserialize)]
pub struct RelayReply {
  #[serde(rename = "requestId")]
  pub request_id: String,
  pub response: RelayReplyBody,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RelayReplyBody {
  pub ok: bool,
  #[serde(default)]
  pub result: Option<serde_json::Value>,
  #[serde(default)]
  pub error: Option<RelayError>,
}

/// `relay_status`'s return value: enough for the Activity_Panel to show
/// connection state and the exact command a user would paste into an
/// agent's MCP config (design: "Launch command a user puts in their agent
/// config").
#[derive(Debug, Clone, Serialize)]
pub struct RelayStatus {
  #[serde(rename = "socketPath")]
  pub socket_path: String,
  #[serde(rename = "connectedClients")]
  pub connected_clients: usize,
  #[serde(rename = "launchCommand")]
  pub launch_command: String,
  /// The executable path alone, for MCP configs that take `command` and
  /// `args` separately.
  #[serde(rename = "exePath")]
  pub exe_path: String,
}

/// One item on the single-consumer queue: the parsed request, the
/// write-back closure for the connection it arrived on (see
/// `socket::start_listener_thread`'s `on_request` callback), and the
/// `oneshot` the consumer blocks on until `relay_reply` resolves it.
struct QueueItem {
  request: RelayRequest,
  respond: Box<dyn FnOnce(serde_json::Value) + Send>,
}

/// Tauri-managed state: the sender half of the queue (clonable, handed to
/// every connection's reader thread) and the pending-reply map the
/// `relay_reply` command resolves against.
pub struct RelayState {
  queue_tx: SyncSender<QueueItem>,
  pending: Mutex<HashMap<String, mpsc::Sender<RelayReplyBody>>>,
  connected_clients: AtomicUsize,
  socket_path_display: String,
}

impl RelayState {
  fn connection_opened(&self) {
    self.connected_clients.fetch_add(1, Ordering::SeqCst);
  }

  fn connection_closed(&self) {
    self.connected_clients.fetch_sub(1, Ordering::SeqCst);
  }
}

/// Builds the `RelayState`, starts the Local_Relay socket listener wired to
/// push parsed requests onto the single-consumer queue, and starts the one
/// consumer thread that drains the queue strictly one request at a time —
/// emitting `bilo:relay-request` to the webview and blocking until the
/// matching `relay_reply` arrives (or the connection the request came from
/// closes first) before taking the next item.
///
/// Call once from `tauri::Builder::setup()`.
pub fn init(app: &AppHandle) {
  let (queue_tx, queue_rx): (SyncSender<QueueItem>, Receiver<QueueItem>) =
    mpsc::sync_channel(QUEUE_CAPACITY);

  let socket_path_display = match socket::resolve_socket_path_display() {
    Ok(display) => display,
    Err(err) => {
      log::error!("bilo relay: failed to resolve the socket path for display: {err}");
      String::new()
    }
  };

  let state = RelayState {
    queue_tx: queue_tx.clone(),
    pending: Mutex::new(HashMap::new()),
    connected_clients: AtomicUsize::new(0),
    socket_path_display,
  };
  app.manage(state);

  let app_for_socket = app.clone();
  let app_for_open = app.clone();
  let app_for_close = app.clone();
  socket::start_listener_thread(
    move |value, respond| {
      let request: RelayRequest = match serde_json::from_value(value) {
        Ok(request) => request,
        Err(err) => {
          log::warn!("bilo relay: request did not match RelayRequest shape: {err}");
          respond(
            serde_json::to_value(RelayResponse {
              v: 1,
              request_id: String::new(),
              seq: 0,
              ok: false,
              result: None,
              error: Some(RelayError {
                code: "invalid_arguments".to_string(),
                message: format!("malformed relay request: {err}"),
                data: None,
              }),
            })
            .unwrap_or(serde_json::Value::Null),
          );
          return;
        }
      };
      let state: State<'_, RelayState> = app_for_socket.state();
      if state.queue_tx.send(QueueItem { request, respond }).is_err() {
        log::error!("bilo relay: the request consumer thread is gone; dropping a request");
      }
    },
    move || {
      let state: State<'_, RelayState> = app_for_open.state();
      state.connection_opened();
    },
    move || {
      let state: State<'_, RelayState> = app_for_close.state();
      state.connection_closed();
    },
  );

  let app_for_consumer = app.clone();
  std::thread::spawn(move || consume_queue(app_for_consumer, queue_rx));
}

/// The single consumer: takes exactly one `QueueItem` at a time, emits it
/// to the webview, and blocks until `relay_reply` resolves the reply
/// channel registered for it (or the channel is dropped — which happens
/// when the owning connection closes mid-call, see `socket.rs`'s
/// `handle_connection`, in which case no partial state has been applied
/// anywhere and `respond` is simply never called).
fn consume_queue(app: AppHandle, queue_rx: Receiver<QueueItem>) {
  for item in queue_rx {
    let request_id = item.request.request_id.clone();
    let seq = item.request.seq;

    let (reply_tx, reply_rx) = mpsc::channel::<RelayReplyBody>();
    {
      let state: State<'_, RelayState> = app.state();
      state.pending.lock().unwrap().insert(request_id.clone(), reply_tx);
    }

    let envelope = RelayEnvelope { request_id: request_id.clone(), request: item.request };
    log::debug!("bilo relay: dispatching {} ({:?})", envelope.request_id, envelope.request.tool);
    if let Err(err) = app.emit("bilo:relay-request", &envelope) {
      log::error!("bilo relay: failed to emit bilo:relay-request: {err}");
      let state: State<'_, RelayState> = app.state();
      state.pending.lock().unwrap().remove(&request_id);
      // Nothing has been applied; answering with `internal` here is safe —
      // the MCP-side relay client maps it straight to -32603.
      (item.respond)(
        serde_json::to_value(RelayResponse {
          v: 1,
          request_id,
          seq,
          ok: false,
          result: None,
          error: Some(RelayError::internal("failed to reach the running Bilo window")),
        })
        .unwrap_or(serde_json::Value::Null),
      );
      continue;
    }

    // Block this single consumer until the webview replies. If the
    // connection that submitted the request closes while we wait, the
    // queue item's `respond` closure still exists (it belongs to the
    // connection's writer, not the channel), so the write simply fails
    // silently inside `respond` itself — no special-casing needed here.
    match reply_rx.recv_timeout(REPLY_TIMEOUT) {
      Ok(body) => {
        (item.respond)(
          serde_json::to_value(RelayResponse {
            v: 1,
            request_id,
            seq,
            ok: body.ok,
            result: body.result,
            error: body.error,
          })
          .unwrap_or(serde_json::Value::Null),
        );
      }
      Err(_) => {
        // Either the webview never answered within REPLY_TIMEOUT (it may
        // still be loading, or the handler threw), or the pending entry was
        // dropped. Remove it so a late `relay_reply` is a harmless no-op and
        // the queue keeps moving.
        {
          let state: State<'_, RelayState> = app.state();
          state.pending.lock().unwrap().remove(&request_id);
        }
        // The pending entry was dropped without a reply — can only happen
        // if `relay_reply` is never called for this requestId. Answer
        // `internal` rather than hang forever; no app-side state has been
        // mutated by this relay module itself (writes happen in the
        // webview's own handler before it calls `relay_reply`, so a
        // missing reply here means the webview's write path, if any,
        // already decided the outcome and simply failed to report it).
        (item.respond)(
          serde_json::to_value(RelayResponse {
            v: 1,
            request_id,
            seq,
            ok: false,
            result: None,
            error: Some(RelayError::internal("no reply was received from the running window")),
          })
          .unwrap_or(serde_json::Value::Null),
        );
      }
    }
  }
}

/// Webview -> Rust core: delivers the result of one `bilo:relay-request`.
/// Resolves the pending reply channel for `reply.requestId`, letting the
/// blocked consumer thread hand the response back to the exact connection
/// that asked. Replying to an unknown or already-resolved `requestId` (for
/// example a duplicate call, or one that arrives after the owning
/// connection already closed) is not an error from the webview's point of
/// view — it is simply a no-op, since there is nothing left to resolve.
#[tauri::command]
pub fn relay_reply(state: State<'_, RelayState>, reply: RelayReply) -> Result<(), String> {
  let sender = state.pending.lock().map_err(|_| "relay state lock poisoned".to_string())?.remove(&reply.request_id);
  log::debug!("bilo relay: reply for {} (pending: {})", reply.request_id, sender.is_some());
  if let Some(sender) = sender {
    // Ignore the send error: it only fails if the consumer already gave up
    // waiting (e.g. the owning connection closed), in which case there is
    // no one left to deliver the reply to.
    let _ = sender.send(reply.response);
  }
  Ok(())
}

/// Webview -> Rust core: the socket path, how many MCP processes currently
/// hold an open connection, and the exact command to launch `bilo mcp` on
/// this platform (computed from `std::env::current_exe()`), so what the
/// Activity_Panel displays is always what will actually work.
#[tauri::command]
pub fn relay_status(state: State<'_, RelayState>) -> RelayStatus {
  RelayStatus {
    socket_path: state.socket_path_display.clone(),
    connected_clients: state.connected_clients.load(Ordering::SeqCst),
    launch_command: launch_command(),
    exe_path: std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "bilo".to_string()),
  }
}

/// The command a user would put in an MCP-capable agent's configuration to
/// launch Bilo's stdio `mcp` subcommand (task 15.1). Falls back to a
/// generic hint if the running executable's path cannot be determined.
fn launch_command() -> String {
  match std::env::current_exe() {
    Ok(path) => format!("{} mcp", path.display()),
    Err(_) => "bilo mcp".to_string(),
  }
}
