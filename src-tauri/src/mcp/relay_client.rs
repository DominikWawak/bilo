//! The MCP-process side of the Local_Relay (task 15.2): one persistent
//! connection to the running Bilo app's local socket / named pipe, NDJSON
//! framing, and request/response matching by `requestId`.
//!
//! The connection is opened lazily on the first call and re-opened on the
//! next call after any failure, so an agent that starts before Bilo gets a
//! clear `bilo_not_running` error and then works as soon as Bilo is opened,
//! without restarting the agent (Requirement 3.15).
//!
//! Nothing here opens a network socket: the transport is `interprocess`'s
//! local socket, which is a Unix domain socket on Unix and a named pipe on
//! Windows (Requirement 4.16).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use interprocess::local_socket::{prelude::*, GenericFilePath, Stream};
use interprocess::TryClone;
use serde_json::{json, Value};

/// An error from the relay, mapped onto a tool error by the caller.
#[derive(Debug, Clone)]
pub struct RelayCallError {
  pub code: String,
  pub message: String,
  pub data: Option<Value>,
}

impl RelayCallError {
  pub fn not_running() -> Self {
    Self {
      code: "bilo_not_running".to_string(),
      message: "Bilo is not running. Open the Bilo app, then retry this call.".to_string(),
      data: None,
    }
  }
}

type PendingMap = Arc<Mutex<HashMap<String, mpsc::Sender<Value>>>>;

struct Connection {
  writer: Stream,
  pending: PendingMap,
  alive: Arc<AtomicBool>,
}

pub struct RelayClient {
  conn: Option<Connection>,
  seq: u64,
  pub client_name: String,
}

impl RelayClient {
  pub fn new() -> Self {
    Self { conn: None, seq: 0, client_name: "unknown-agent".to_string() }
  }

  fn connect() -> std::io::Result<Connection> {
    #[cfg(unix)]
    let stream = {
      let path = crate::relay::socket::resolve_socket_path()?;
      if !path.exists() {
        return Err(std::io::Error::new(std::io::ErrorKind::NotFound, "relay socket absent"));
      }
      let name = path
        .as_path()
        .to_fs_name::<GenericFilePath>()
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
      Stream::connect(name)?
    };
    #[cfg(windows)]
    let stream = {
      let path = crate::relay::socket::resolve_socket_path()?;
      let name = path
        .as_str()
        .to_fs_name::<GenericFilePath>()
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
      Stream::connect(name)?
    };

    let reader_stream = stream.try_clone()?;
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let alive = Arc::new(AtomicBool::new(true));

    let pending_for_reader = Arc::clone(&pending);
    let alive_for_reader = Arc::clone(&alive);
    std::thread::spawn(move || {
      let reader = BufReader::new(reader_stream);
      for line in reader.lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
          continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
          super::diag(&format!("relay: ignoring malformed line from Bilo: {line}"));
          continue;
        };
        let request_id = value.get("requestId").and_then(Value::as_str).unwrap_or("").to_string();
        if let Ok(mut map) = pending_for_reader.lock() {
          if let Some(tx) = map.remove(&request_id) {
            let _ = tx.send(value);
          }
        }
      }
      alive_for_reader.store(false, Ordering::SeqCst);
      // Dropping every waiting sender wakes each caller with a disconnect.
      if let Ok(mut map) = pending_for_reader.lock() {
        map.clear();
      }
    });

    Ok(Connection { writer: stream, pending, alive })
  }

  fn ensure_connected(&mut self) -> Result<(), RelayCallError> {
    let healthy = self.conn.as_ref().map(|c| c.alive.load(Ordering::SeqCst)).unwrap_or(false);
    if healthy {
      return Ok(());
    }
    self.conn = None;
    match Self::connect() {
      Ok(conn) => {
        self.conn = Some(conn);
        Ok(())
      }
      Err(err) => {
        super::diag(&format!("relay: connect failed: {err}"));
        Err(RelayCallError::not_running())
      }
    }
  }

  /// Sends one request and waits up to `timeout` for its response.
  /// Returns the response's `result` on success.
  pub fn call(&mut self, kind: &str, tool: Option<&str>, args: Option<Value>, timeout: Duration) -> Result<Value, RelayCallError> {
    self.ensure_connected()?;
    self.seq += 1;
    let request_id = format!("{}-{}", std::process::id(), self.seq);
    let request = json!({
      "v": 1,
      "requestId": request_id,
      "kind": kind,
      "tool": tool,
      "args": args,
      "clientName": self.client_name,
      "seq": self.seq,
    });

    let conn = self.conn.as_mut().ok_or_else(RelayCallError::not_running)?;
    let (tx, rx) = mpsc::channel::<Value>();
    conn.pending.lock().map_err(|_| RelayCallError::not_running())?.insert(request_id.clone(), tx);

    let mut line = request.to_string();
    line.push('\n');
    if conn.writer.write_all(line.as_bytes()).and_then(|_| conn.writer.flush()).is_err() {
      self.conn = None;
      return Err(RelayCallError::not_running());
    }

    let response = match rx.recv_timeout(timeout) {
      Ok(value) => value,
      Err(mpsc::RecvTimeoutError::Timeout) => {
        if let Some(conn) = self.conn.as_ref() {
          if let Ok(mut map) = conn.pending.lock() {
            map.remove(&request_id);
          }
        }
        return Err(RelayCallError {
          code: "timeout".to_string(),
          message: format!("Bilo did not answer within {} seconds.", timeout.as_secs()),
          data: None,
        });
      }
      Err(mpsc::RecvTimeoutError::Disconnected) => {
        self.conn = None;
        return Err(RelayCallError::not_running());
      }
    };

    if response.get("ok").and_then(Value::as_bool) == Some(true) {
      Ok(response.get("result").cloned().unwrap_or(Value::Null))
    } else {
      let err = response.get("error").cloned().unwrap_or(Value::Null);
      Err(RelayCallError {
        code: err.get("code").and_then(Value::as_str).unwrap_or("internal").to_string(),
        message: err.get("message").and_then(Value::as_str).unwrap_or("Bilo reported an error.").to_string(),
        data: err.get("data").cloned().filter(|d| !d.is_null()),
      })
    }
  }
}
