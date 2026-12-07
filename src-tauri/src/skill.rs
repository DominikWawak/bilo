//! Skill_Installer (Requirement 6; tasks 19.2, 19.3): writes the user's
//! Skill_File into a known agent location.
//!
//! Two kinds of destination:
//! - personal installs (`claude-user`, `kiro-user`) go to a fixed path under
//!   the user's home directory, so every project sees the skill;
//! - project installs go inside a directory the user picked through the
//!   native folder picker in this session (a Workspace_Grant). The webview
//!   cannot name an arbitrary directory: a project install for a directory
//!   that was not returned by `skill_pick_folder` is rejected.
//!
//! The file's location inside the destination is a fixed relative path per
//! convention, never supplied by the caller, and the resolved parent is
//! re-canonicalised after directories are created so a symlink cannot move
//! the write outside the destination (Requirement 4.10, 4.11).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct SkillGrants(Mutex<HashSet<PathBuf>>);

struct Convention {
  id: &'static str,
  personal: bool,
  relative: &'static [&'static str],
}

const CONVENTIONS: &[Convention] = &[
  Convention { id: "claude-user", personal: true, relative: &[".claude", "skills", "bilo", "SKILL.md"] },
  Convention { id: "kiro-user", personal: true, relative: &[".kiro", "skills", "bilo", "SKILL.md"] },
  Convention { id: "claude-project", personal: false, relative: &[".claude", "skills", "bilo", "SKILL.md"] },
  Convention { id: "kiro-project", personal: false, relative: &[".kiro", "skills", "bilo", "SKILL.md"] },
  Convention { id: "cursor-project", personal: false, relative: &[".cursor", "rules", "bilo.mdc"] },
  Convention { id: "agents-project", personal: false, relative: &[".agents", "skills", "bilo", "SKILL.md"] },
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTarget {
  path: String,
  exists: bool,
}

fn home_dir() -> Result<PathBuf, String> {
  #[cfg(windows)]
  let home = std::env::var("USERPROFILE");
  #[cfg(not(windows))]
  let home = std::env::var("HOME");
  home.map(PathBuf::from).map_err(|_| "could not determine your home directory".to_string())
}

fn find_convention(id: &str) -> Result<&'static Convention, String> {
  CONVENTIONS.iter().find(|c| c.id == id).ok_or_else(|| format!("unknown install convention '{id}'"))
}

/// Resolves the destination root for a convention, enforcing the grant for
/// project installs.
fn destination_root(convention: &Convention, dir: Option<&str>, grants: &SkillGrants) -> Result<PathBuf, String> {
  if convention.personal {
    let home = home_dir()?;
    return home.canonicalize().map_err(|e| format!("cannot resolve {}: {e}", home.display()));
  }
  let dir = dir.filter(|d| !d.trim().is_empty()).ok_or("choose a project folder first")?;
  let canonical = Path::new(dir).canonicalize().map_err(|e| format!("cannot resolve {dir}: {e}"))?;
  let granted = grants.0.lock().map_err(|_| "grant state unavailable".to_string())?;
  if !granted.contains(&canonical) {
    return Err(format!("{} was not chosen with the folder picker in this session; choose it again", canonical.display()));
  }
  Ok(canonical)
}

fn target_path(root: &Path, convention: &Convention) -> PathBuf {
  convention.relative.iter().fold(root.to_path_buf(), |path, part| path.join(part))
}

/// Case-insensitive, segment-wise containment check on canonical paths.
fn is_within(root: &Path, candidate: &Path) -> bool {
  let root: Vec<String> = root.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
  let candidate: Vec<String> = candidate.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
  candidate.len() >= root.len() && candidate[..root.len()] == root[..]
}

#[tauri::command]
pub async fn skill_pick_folder(app: AppHandle, grants: State<'_, SkillGrants>) -> Result<Option<String>, String> {
  let picked = app.dialog().file().set_title("Choose the project folder to install the Bilo skill into").blocking_pick_folder();
  let Some(picked) = picked else { return Ok(None) };
  let path = picked.into_path().map_err(|e| format!("unsupported folder: {e}"))?;
  let canonical = path.canonicalize().map_err(|e| format!("cannot resolve {}: {e}", path.display()))?;
  if !canonical.is_dir() {
    return Err(format!("{} is not a folder", canonical.display()));
  }
  grants.0.lock().map_err(|_| "grant state unavailable".to_string())?.insert(canonical.clone());
  Ok(Some(canonical.display().to_string()))
}

#[tauri::command]
pub fn skill_install_target(convention: String, dir: Option<String>, grants: State<'_, SkillGrants>) -> Result<SkillTarget, String> {
  let convention = find_convention(&convention)?;
  let root = destination_root(convention, dir.as_deref(), &grants)?;
  let path = target_path(&root, convention);
  Ok(SkillTarget { exists: path.exists(), path: path.display().to_string() })
}

#[tauri::command]
pub fn skill_install(
  convention: String,
  dir: Option<String>,
  text: String,
  overwrite: bool,
  grants: State<'_, SkillGrants>,
) -> Result<String, String> {
  if text.trim().is_empty() {
    return Err("the skill file is empty".to_string());
  }
  if text.chars().count() > 100_000 {
    return Err("the skill file is longer than 100000 characters".to_string());
  }
  let convention = find_convention(&convention)?;
  let root = destination_root(convention, dir.as_deref(), &grants)?;
  let path = target_path(&root, convention);
  let parent = path.parent().ok_or("invalid destination")?.to_path_buf();

  // Refuse before creating anything if an existing ancestor already escapes.
  let mut existing = parent.clone();
  while !existing.exists() {
    existing = existing.parent().ok_or("invalid destination")?.to_path_buf();
  }
  let existing = existing.canonicalize().map_err(|e| format!("cannot resolve {}: {e}", existing.display()))?;
  if !is_within(&root, &existing) {
    return Err(format!("{} resolves outside {}", path.display(), root.display()));
  }

  std::fs::create_dir_all(&parent).map_err(|e| format!("could not create {}: {e}", parent.display()))?;
  let canonical_parent = parent.canonicalize().map_err(|e| format!("cannot resolve {}: {e}", parent.display()))?;
  if !is_within(&root, &canonical_parent) {
    return Err(format!("{} resolves outside {}", path.display(), root.display()));
  }
  let final_path = canonical_parent.join(path.file_name().ok_or("invalid destination")?);
  if final_path.exists() && !overwrite {
    return Err(format!("exists: {}", final_path.display()));
  }
  if final_path.is_symlink() {
    return Err(format!("{} is a symlink; refusing to write through it", final_path.display()));
  }
  std::fs::write(&final_path, text.as_bytes()).map_err(|e| format!("could not write {}: {e}", final_path.display()))?;
  Ok(final_path.display().to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn containment_is_segment_wise_and_case_insensitive() {
    assert!(is_within(Path::new("/Users/me/proj"), Path::new("/Users/me/proj/.claude/skills")));
    assert!(is_within(Path::new("/Users/me/proj"), Path::new("/users/ME/Proj/.kiro")));
    assert!(!is_within(Path::new("/Users/me/proj"), Path::new("/Users/me/project-two")));
    assert!(!is_within(Path::new("/Users/me/proj"), Path::new("/Users/me")));
  }

  #[test]
  fn project_install_requires_a_grant() {
    let grants = SkillGrants::default();
    let convention = find_convention("claude-project").unwrap();
    let tmp = std::env::temp_dir();
    assert!(destination_root(convention, Some(tmp.to_str().unwrap()), &grants).is_err());
    grants.0.lock().unwrap().insert(tmp.canonicalize().unwrap());
    assert!(destination_root(convention, Some(tmp.to_str().unwrap()), &grants).is_ok());
  }
}
