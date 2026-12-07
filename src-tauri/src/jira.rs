//! Jira Cloud REST calls used by the Jira panel and by the agent's Jira
//! tools. Credentials are passed in by the webview for each call and are
//! never logged or returned. Every command runs its blocking HTTP request on
//! a worker thread so the UI thread never waits on the network.
//!
//! Search uses `POST /rest/api/3/search/jql`; the older `/rest/api/3/search`
//! endpoint has been removed from Jira Cloud.

use reqwest::blocking::Client;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraAuth {
  pub base_url: String,
  pub email: String,
  pub api_token: String,
}

fn validate_auth(auth: &JiraAuth) -> Result<String, String> {
  let base = auth.base_url.trim().trim_end_matches('/').to_string();
  if !base.starts_with("https://") {
    return Err("Jira base URL must start with https:// (Settings → Jira)".to_string());
  }
  if auth.email.trim().is_empty() || auth.api_token.trim().is_empty() {
    return Err("Jira email and API token are not set (Settings → Jira)".to_string());
  }
  Ok(base)
}

/// Issue keys are interpolated into URL paths, so only the real key shape is
/// accepted (`ABC-123`).
fn validate_key(key: &str) -> Result<String, String> {
  let key = key.trim().to_uppercase();
  let mut parts = key.splitn(2, '-');
  let project = parts.next().unwrap_or("");
  let number = parts.next().unwrap_or("");
  let project_ok = !project.is_empty()
    && project.len() <= 32
    && project.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false)
    && project.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
  let number_ok = !number.is_empty() && number.len() <= 12 && number.chars().all(|c| c.is_ascii_digit());
  if project_ok && number_ok {
    Ok(key)
  } else {
    Err(format!("'{key}' is not a Jira issue key (expected e.g. ABC-123)"))
  }
}

fn client() -> Result<Client, String> {
  Client::builder()
    .timeout(std::time::Duration::from_secs(20))
    .build()
    .map_err(|e| format!("HTTP client error: {e}"))
}

fn auth_header(auth: &JiraAuth) -> String {
  use base64::Engine as _;
  let encoded = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", auth.email.trim(), auth.api_token.trim()));
  format!("Basic {encoded}")
}

fn send(auth: &JiraAuth, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
  let base = validate_auth(auth)?;
  let url = format!("{base}{path}");
  let mut request = client()?
    .request(method, &url)
    .header("Authorization", auth_header(auth))
    .header("Accept", "application/json");
  if let Some(body) = body {
    request = request.json(&body);
  }
  let response = request.send().map_err(|e| format!("Jira request failed: {e}"))?;
  let status = response.status();
  let text = response.text().unwrap_or_default();
  if !status.is_success() {
    let detail = serde_json::from_str::<Value>(&text)
      .ok()
      .map(|v| {
        let mut messages: Vec<String> = v
          .get("errorMessages")
          .and_then(Value::as_array)
          .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
          .unwrap_or_default();
        if let Some(errors) = v.get("errors").and_then(Value::as_object) {
          for (field, message) in errors {
            messages.push(format!("{field}: {}", message.as_str().unwrap_or("")));
          }
        }
        messages.join("; ")
      })
      .unwrap_or_default();
    let hint = if status.as_u16() == 401 || status.as_u16() == 403 {
      " — check your email and API token in Settings → Jira"
    } else {
      ""
    };
    return Err(format!("Jira returned HTTP {}{}{}", status.as_u16(), if detail.is_empty() { String::new() } else { format!(": {detail}") }, hint));
  }
  if text.trim().is_empty() {
    return Ok(Value::Null);
  }
  serde_json::from_str(&text).map_err(|e| format!("Jira response parse error: {e}"))
}

/* ── Atlassian Document Format helpers ───────────────────────────────── */

/// Flattens an ADF document to plain text: one line per paragraph, list
/// item, or heading.
pub fn adf_to_text(node: &Value) -> String {
  fn walk(node: &Value, out: &mut String) {
    match node.get("type").and_then(Value::as_str) {
      Some("text") => out.push_str(node.get("text").and_then(Value::as_str).unwrap_or("")),
      Some("hardBreak") => out.push('\n'),
      Some("mention") => out.push_str(node.pointer("/attrs/text").and_then(Value::as_str).unwrap_or("@someone")),
      Some("inlineCard") => out.push_str(node.pointer("/attrs/url").and_then(Value::as_str).unwrap_or("")),
      Some("emoji") => out.push_str(node.pointer("/attrs/text").and_then(Value::as_str).unwrap_or("")),
      kind => {
        let is_block = matches!(kind, Some("paragraph" | "heading" | "listItem" | "codeBlock" | "blockquote" | "rule"));
        if kind == Some("listItem") {
          out.push_str("- ");
        }
        if let Some(children) = node.get("content").and_then(Value::as_array) {
          for child in children {
            walk(child, out);
          }
        }
        if is_block && !out.ends_with('\n') {
          out.push('\n');
        }
      }
    }
  }
  let mut out = String::new();
  walk(node, &mut out);
  out.trim_end().to_string()
}

/// Builds an ADF document from plain text: blank lines separate paragraphs,
/// single newlines become hard breaks.
pub fn text_to_adf(text: &str) -> Value {
  let paragraphs: Vec<Value> = text
    .replace("\r\n", "\n")
    .split("\n\n")
    .filter(|p| !p.trim().is_empty())
    .map(|paragraph| {
      let mut content = Vec::new();
      for (i, line) in paragraph.split('\n').enumerate() {
        if i > 0 {
          content.push(json!({ "type": "hardBreak" }));
        }
        if !line.is_empty() {
          content.push(json!({ "type": "text", "text": line }));
        }
      }
      json!({ "type": "paragraph", "content": content })
    })
    .collect();
  json!({ "type": "doc", "version": 1, "content": paragraphs })
}

fn status_category(key: &str) -> &'static str {
  match key {
    "done" => "done",
    "indeterminate" => "inProgress",
    _ => "todo",
  }
}

fn summarize_issue(base: &str, issue: &Value) -> Value {
  let key = issue.get("key").and_then(Value::as_str).unwrap_or("");
  let fields = issue.get("fields").cloned().unwrap_or(Value::Null);
  json!({
    "key": key,
    "url": format!("{base}/browse/{key}"),
    "summary": fields.get("summary").and_then(Value::as_str).unwrap_or(""),
    "status": fields.pointer("/status/name").and_then(Value::as_str).unwrap_or(""),
    "statusCategory": status_category(fields.pointer("/status/statusCategory/key").and_then(Value::as_str).unwrap_or("")),
    "issueType": fields.pointer("/issuetype/name").and_then(Value::as_str).unwrap_or(""),
    "priority": fields.pointer("/priority/name").and_then(Value::as_str).unwrap_or(""),
    "assignee": fields.pointer("/assignee/displayName").and_then(Value::as_str),
    "updated": fields.get("updated").and_then(Value::as_str).unwrap_or(""),
    "dueDate": fields.get("duedate").and_then(Value::as_str),
  })
}

/* ── Blocking implementations ────────────────────────────────────────── */

fn search_blocking(auth: JiraAuth, jql: String, max_results: u32) -> Result<Value, String> {
  let base = validate_auth(&auth)?;
  let jql = jql.trim().to_string();
  if jql.is_empty() || jql.len() > 2000 {
    return Err("JQL must be 1 to 2000 characters".to_string());
  }
  let body = json!({
    "jql": jql,
    "maxResults": max_results.clamp(1, 100),
    "fields": ["summary", "status", "issuetype", "priority", "assignee", "updated", "duedate"],
  });
  let response = send(&auth, reqwest::Method::POST, "/rest/api/3/search/jql", Some(body))?;
  let issues: Vec<Value> = response
    .get("issues")
    .and_then(Value::as_array)
    .map(|issues| issues.iter().map(|i| summarize_issue(&base, i)).collect())
    .unwrap_or_default();
  Ok(json!({
    "issues": issues,
    "isLast": response.get("isLast").and_then(Value::as_bool).unwrap_or(true),
  }))
}

fn get_issue_blocking(auth: JiraAuth, key: String) -> Result<Value, String> {
  let base = validate_auth(&auth)?;
  let key = validate_key(&key)?;
  let issue = send(
    &auth,
    reqwest::Method::GET,
    &format!("/rest/api/3/issue/{key}?fields=summary,status,issuetype,priority,assignee,reporter,description,comment,updated,created,labels,parent,duedate"),
    None,
  )?;
  let mut summary = summarize_issue(&base, &issue);
  let fields = issue.get("fields").cloned().unwrap_or(Value::Null);
  let description = fields.get("description").filter(|d| !d.is_null()).map(adf_to_text).unwrap_or_default();
  let comments: Vec<Value> = fields
    .pointer("/comment/comments")
    .and_then(Value::as_array)
    .map(|all| {
      let skip = all.len().saturating_sub(10);
      all
        .iter()
        .skip(skip)
        .map(|c| {
          json!({
            "author": c.pointer("/author/displayName").and_then(Value::as_str).unwrap_or(""),
            "created": c.get("created").and_then(Value::as_str).unwrap_or(""),
            "text": c.get("body").map(adf_to_text).unwrap_or_default(),
          })
        })
        .collect()
    })
    .unwrap_or_default();
  summary["description"] = json!(description);
  summary["reporter"] = json!(fields.pointer("/reporter/displayName").and_then(Value::as_str));
  summary["created"] = json!(fields.get("created").and_then(Value::as_str).unwrap_or(""));
  summary["labels"] = fields.get("labels").cloned().unwrap_or(json!([]));
  summary["parent"] = json!(fields.pointer("/parent/key").and_then(Value::as_str));
  summary["recentComments"] = json!(comments);
  Ok(summary)
}

fn add_comment_blocking(auth: JiraAuth, key: String, text: String) -> Result<Value, String> {
  let key = validate_key(&key)?;
  if text.trim().is_empty() || text.len() > 30_000 {
    return Err("Comment text must be 1 to 30000 characters".to_string());
  }
  let created = send(
    &auth,
    reqwest::Method::POST,
    &format!("/rest/api/3/issue/{key}/comment"),
    Some(json!({ "body": text_to_adf(&text) })),
  )?;
  Ok(json!({ "key": key, "commentId": created.get("id").and_then(Value::as_str).unwrap_or("") }))
}

fn transitions_blocking(auth: JiraAuth, key: String) -> Result<Value, String> {
  let key = validate_key(&key)?;
  let response = send(&auth, reqwest::Method::GET, &format!("/rest/api/3/issue/{key}/transitions"), None)?;
  let transitions: Vec<Value> = response
    .get("transitions")
    .and_then(Value::as_array)
    .map(|all| {
      all
        .iter()
        .map(|t| {
          json!({
            "id": t.get("id").and_then(Value::as_str).unwrap_or(""),
            "name": t.get("name").and_then(Value::as_str).unwrap_or(""),
            "toStatus": t.pointer("/to/name").and_then(Value::as_str).unwrap_or(""),
            "toStatusCategory": status_category(t.pointer("/to/statusCategory/key").and_then(Value::as_str).unwrap_or("")),
          })
        })
        .collect()
    })
    .unwrap_or_default();
  Ok(json!({ "key": key, "transitions": transitions }))
}

fn transition_blocking(auth: JiraAuth, key: String, transition: String) -> Result<Value, String> {
  let key = validate_key(&key)?;
  let wanted = transition.trim().to_lowercase();
  if wanted.is_empty() {
    return Err("transition is required (an id or a name from bilo_jira_list_transitions)".to_string());
  }
  let listed = transitions_blocking(auth.clone(), key.clone())?;
  let all = listed.get("transitions").and_then(Value::as_array).cloned().unwrap_or_default();
  let chosen = all.iter().find(|t| {
    t["id"].as_str() == Some(transition.trim())
      || t["name"].as_str().map(|n| n.to_lowercase()) == Some(wanted.clone())
      || t["toStatus"].as_str().map(|n| n.to_lowercase()) == Some(wanted.clone())
  });
  let Some(chosen) = chosen else {
    let names: Vec<String> = all.iter().filter_map(|t| t["name"].as_str().map(str::to_string)).collect();
    return Err(format!("No transition '{transition}' on {key}. Available: {}", names.join(", ")));
  };
  let id = chosen["id"].as_str().unwrap_or("").to_string();
  send(
    &auth,
    reqwest::Method::POST,
    &format!("/rest/api/3/issue/{key}/transitions"),
    Some(json!({ "transition": { "id": id } })),
  )?;
  Ok(json!({ "key": key, "transition": chosen["name"], "newStatus": chosen["toStatus"] }))
}

fn create_issue_blocking(
  auth: JiraAuth,
  project_key: String,
  summary: String,
  issue_type: String,
  description: Option<String>,
) -> Result<Value, String> {
  let base = validate_auth(&auth)?;
  let project_key = project_key.trim().to_uppercase();
  if project_key.is_empty() || project_key.len() > 32 || !project_key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
    return Err(format!("'{project_key}' is not a Jira project key"));
  }
  let summary = summary.trim().to_string();
  if summary.is_empty() || summary.len() > 255 {
    return Err("summary must be 1 to 255 characters".to_string());
  }
  let mut fields = json!({
    "project": { "key": project_key },
    "summary": summary,
    "issuetype": { "name": if issue_type.trim().is_empty() { "Task" } else { issue_type.trim() } },
  });
  if let Some(description) = description.filter(|d| !d.trim().is_empty()) {
    fields["description"] = text_to_adf(&description);
  }
  let created = send(&auth, reqwest::Method::POST, "/rest/api/3/issue", Some(json!({ "fields": fields })))?;
  let key = created.get("key").and_then(Value::as_str).unwrap_or("").to_string();
  Ok(json!({ "key": key, "url": format!("{base}/browse/{key}") }))
}

async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("Jira worker failed: {e}"))?
}

/* ── Tauri commands ──────────────────────────────────────────────────── */

#[tauri::command]
pub async fn jira_search(auth: JiraAuth, jql: String, max_results: Option<u32>) -> Result<Value, String> {
  off_thread(move || search_blocking(auth, jql, max_results.unwrap_or(30))).await
}

#[tauri::command]
pub async fn jira_get_issue(auth: JiraAuth, key: String) -> Result<Value, String> {
  off_thread(move || get_issue_blocking(auth, key)).await
}

#[tauri::command]
pub async fn jira_add_comment(auth: JiraAuth, key: String, text: String) -> Result<Value, String> {
  off_thread(move || add_comment_blocking(auth, key, text)).await
}

#[tauri::command]
pub async fn jira_list_transitions(auth: JiraAuth, key: String) -> Result<Value, String> {
  off_thread(move || transitions_blocking(auth, key)).await
}

#[tauri::command]
pub async fn jira_transition_issue(auth: JiraAuth, key: String, transition: String) -> Result<Value, String> {
  off_thread(move || transition_blocking(auth, key, transition)).await
}

#[tauri::command]
pub async fn jira_create_issue(
  auth: JiraAuth,
  project_key: String,
  summary: String,
  issue_type: Option<String>,
  description: Option<String>,
) -> Result<Value, String> {
  off_thread(move || create_issue_blocking(auth, project_key, summary, issue_type.unwrap_or_default(), description)).await
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn keys_are_validated() {
    assert_eq!(validate_key("abc-12").unwrap(), "ABC-12");
    assert!(validate_key("ABC-12/../x").is_err());
    assert!(validate_key("12-ABC").is_err());
    assert!(validate_key("ABC").is_err());
  }

  #[test]
  fn adf_round_trip_keeps_text() {
    let adf = text_to_adf("First line\nsecond line\n\nNew paragraph");
    assert_eq!(adf_to_text(&adf), "First line\nsecond line\nNew paragraph");
  }
}
