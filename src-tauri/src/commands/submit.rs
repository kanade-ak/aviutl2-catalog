use std::io::{Read, Write};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use chrono::Local;
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const BLOCKED_UPSTREAM_REPOS: &[&str] = &["neosku/aviutl2-catalog-data"];
const GH_API_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_GH_OUTPUT_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GhPrFileInput {
    pub path: String,
    pub content_base64: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitCatalogPrViaGhRequest {
    pub repo: String,
    pub base_branch: Option<String>,
    pub title: String,
    pub body: String,
    pub branch_prefix: Option<String>,
    pub labels: Vec<String>,
    pub files: Vec<GhPrFileInput>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubmitCatalogPrViaGhResponse {
    pub pr_url: String,
    pub message: String,
}

fn validate_test_repo(repo: &str) -> Result<String, String> {
    let trimmed = repo.trim().trim_matches('/');
    let Some((owner, name)) = trimmed.split_once('/') else {
        return Err(format!("invalid GitHub repository format (expected owner/repo): {}", repo));
    };
    if owner.is_empty()
        || name.is_empty()
        || owner == "."
        || owner == ".."
        || name == "."
        || name == ".."
        || name.contains('/')
        || !owner.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!("invalid GitHub repository name: {}", repo));
    }
    let normalized = format!("{owner}/{name}");
    if BLOCKED_UPSTREAM_REPOS.iter().any(|blocked| normalized.eq_ignore_ascii_case(blocked)) {
        return Err(format!(
            "safety guard blocked direct gh PR submission to upstream repository: {}",
            normalized
        ));
    }
    Ok(normalized)
}

fn validate_and_encode_git_branch(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.ends_with('.')
        || trimmed.ends_with(".lock")
        || trimmed.contains("..")
        || trimmed.contains("//")
        || trimmed.contains("@{")
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '\\' | '?' | '#' | '*' | '~' | '^' | ':'))
    {
        return Err(format!("invalid base branch name: {}", raw));
    }
    let encoded = trimmed
        .split('/')
        .map(|seg| utf8_percent_encode(seg, NON_ALPHANUMERIC).to_string())
        .collect::<Vec<_>>()
        .join("/");
    Ok((trimmed.to_string(), encoded))
}

fn validate_repo_relative_path(path: &str) -> Result<String, String> {
    let normalized = path.trim().replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains('\0') {
        return Err(format!("invalid repository file path: {}", path));
    }
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!("unsafe repository file path: {}", path));
        }
    }
    Ok(normalized)
}

fn sanitize_branch_segment(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if matches!(ch, '-' | '_' | '.') && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= 32 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "package".to_string()
    } else {
        trimmed
    }
}

fn read_pipe_bounded<R: Read>(mut reader: R, max_bytes: u64) -> Vec<u8> {
    let mut out = Vec::new();
    let _ = reader.by_ref().take(max_bytes).read_to_end(&mut out);
    out
}

fn run_command_with_timeout(
    mut cmd: Command,
    stdin_payload: Option<Vec<u8>>,
    timeout: Duration,
    label: &str,
) -> Result<Output, String> {
    if stdin_payload.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("{label} の起動に失敗しました: {e}"))?;
    let stdin_handle = stdin_payload.and_then(|payload| {
        child.stdin.take().map(|mut stdin| {
            thread::spawn(move || -> Result<(), String> {
                stdin.write_all(&payload).map_err(|e| format!("failed to write stdin: {e}"))?;
                Ok(())
            })
        })
    });
    let stdout_handle = child.stdout.take().map(|stdout| thread::spawn(move || read_pipe_bounded(stdout, MAX_GH_OUTPUT_BYTES)));
    let stderr_handle = child.stderr.take().map(|stderr| thread::spawn(move || read_pipe_bounded(stderr, MAX_GH_OUTPUT_BYTES)));

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(handle) = stdin_handle {
                        let _ = handle.join();
                    }
                    if let Some(handle) = stdout_handle {
                        let _ = handle.join();
                    }
                    if let Some(handle) = stderr_handle {
                        let _ = handle.join();
                    }
                    return Err(format!("{label} timed out after {} seconds and was terminated", timeout.as_secs()));
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("failed to wait for {label}: {e}"));
            }
        }
    };

    if let Some(handle) = stdin_handle {
        if let Ok(Err(err)) = handle.join() {
            if status.success() {
                return Err(err);
            }
        }
    }
    let stdout = stdout_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    let stderr = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    Ok(Output { status, stdout, stderr })
}

fn run_gh_api(endpoint: &str, method: Option<&str>, body: Option<&Value>) -> Result<Value, String> {
    let mut cmd = Command::new("gh");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.arg("api").arg(endpoint);
    if let Some(m) = method {
        cmd.arg("--method").arg(m);
    }
    let stdin_payload = match body {
        Some(payload) => {
            cmd.arg("--input").arg("-");
            Some(serde_json::to_vec(payload).map_err(|e| format!("failed to serialize gh api payload: {e}"))?)
        }
        None => None,
    };

    let output = run_command_with_timeout(
        cmd,
        stdin_payload,
        GH_API_TIMEOUT,
        &format!("gh CLI (gh auth login を確認してください) [api {endpoint}]"),
    )?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("gh api {} failed: {}", endpoint, detail));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    if stdout.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&stdout).map_err(|e| format!("failed to parse gh api {} response: {}", endpoint, e))
}

fn submit_catalog_pr_via_gh_sync(request: SubmitCatalogPrViaGhRequest) -> Result<SubmitCatalogPrViaGhResponse, String> {
    let repo = validate_test_repo(&request.repo)?;
    if request.files.is_empty() {
        return Err("送信するファイルがありません。".to_string());
    }
    let mut validated_files: Vec<(String, String)> = Vec::with_capacity(request.files.len());
    for file in &request.files {
        let clean_path = validate_repo_relative_path(&file.path)?;
        validated_files.push((clean_path, file.content_base64.clone()));
    }

    let (base_branch, encoded_base_branch) = match request.base_branch.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(branch) => validate_and_encode_git_branch(branch)?,
        None => {
            let repo_info = run_gh_api(&format!("repos/{repo}"), None, None)?;
            let default_branch = repo_info
                .get("default_branch")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("main");
            validate_and_encode_git_branch(default_branch)?
        }
    };

    let ref_info = run_gh_api(&format!("repos/{repo}/git/ref/heads/{encoded_base_branch}"), None, None)?;
    let base_commit_sha = ref_info
        .get("object")
        .and_then(|o| o.get("sha"))
        .and_then(Value::as_str)
        .ok_or_else(|| format!("base branch '{}' SHA not found in {}", base_branch, repo))?
        .to_string();

    let commit_info = run_gh_api(&format!("repos/{repo}/git/commits/{base_commit_sha}"), None, None)?;
    let base_tree_sha = commit_info
        .get("tree")
        .and_then(|t| t.get("sha"))
        .and_then(Value::as_str)
        .ok_or_else(|| "base tree SHA not found".to_string())?
        .to_string();

    let mut tree_entries = Vec::with_capacity(validated_files.len());
    for (path, content_base64) in &validated_files {
        let blob_res = run_gh_api(
            &format!("repos/{repo}/git/blobs"),
            Some("POST"),
            Some(&json!({
                "content": content_base64,
                "encoding": "base64"
            })),
        )?;
        let blob_sha = blob_res
            .get("sha")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("blob SHA missing for {}", path))?;
        tree_entries.push(json!({
            "path": path,
            "mode": "100644",
            "type": "blob",
            "sha": blob_sha
        }));
    }

    let new_tree = run_gh_api(
        &format!("repos/{repo}/git/trees"),
        Some("POST"),
        Some(&json!({
            "base_tree": base_tree_sha,
            "tree": tree_entries
        })),
    )?;
    let new_tree_sha = new_tree
        .get("sha")
        .and_then(Value::as_str)
        .ok_or_else(|| "new tree SHA missing".to_string())?;

    let commit_title = request.title.trim();
    let commit_message = if commit_title.is_empty() {
        "Catalog package submission"
    } else {
        commit_title
    };
    let new_commit = run_gh_api(
        &format!("repos/{repo}/git/commits"),
        Some("POST"),
        Some(&json!({
            "message": commit_message,
            "tree": new_tree_sha,
            "parents": [base_commit_sha]
        })),
    )?;
    let new_commit_sha = new_commit
        .get("sha")
        .and_then(Value::as_str)
        .ok_or_else(|| "new commit SHA missing".to_string())?;

    let now = Local::now();
    let prefix = sanitize_branch_segment(request.branch_prefix.as_deref().unwrap_or("package"));
    let suffix = now.timestamp_subsec_millis() % 1000;
    let branch_name = format!("add-{}-{}-{:03}", prefix, now.format("%Y%m%d-%H%M%S"), suffix);

    let _ = run_gh_api(
        &format!("repos/{repo}/git/refs"),
        Some("POST"),
        Some(&json!({
            "ref": format!("refs/heads/{branch_name}"),
            "sha": new_commit_sha
        })),
    )?;

    let pr_res = match run_gh_api(
        &format!("repos/{repo}/pulls"),
        Some("POST"),
        Some(&json!({
            "title": commit_message,
            "head": branch_name,
            "base": base_branch,
            "body": request.body
        })),
    ) {
        Ok(res) => res,
        Err(err) => {
            if let Err(cleanup_err) = run_gh_api(&format!("repos/{repo}/git/refs/heads/{branch_name}"), Some("DELETE"), None) {
                tracing::warn!("Failed to clean up orphaned branch '{}' in {}: {}", branch_name, repo, cleanup_err);
            }
            return Err(err);
        }
    };
    let pr_url = pr_res
        .get("html_url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if let Some(pr_number) = pr_res.get("number").and_then(Value::as_u64) {
        let labels: Vec<String> = request
            .labels
            .iter()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        if !labels.is_empty() {
            if let Err(err) = run_gh_api(
                &format!("repos/{repo}/issues/{pr_number}/labels"),
                Some("POST"),
                Some(&json!({ "labels": labels })),
            ) {
                tracing::warn!("Failed to attach labels to PR #{} in {}: {}", pr_number, repo, err);
            }
        }
    }

    Ok(SubmitCatalogPrViaGhResponse {
        pr_url,
        message: format!("テストリポジトリ ({repo}) に Pull Request を作成しました。"),
    })
}

#[tauri::command]
pub async fn submit_catalog_pr_via_gh(request: SubmitCatalogPrViaGhRequest) -> Result<SubmitCatalogPrViaGhResponse, String> {
    tauri::async_runtime::spawn_blocking(move || submit_catalog_pr_via_gh_sync(request))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_upstream_neosku_repo_case_insensitively() {
        assert!(validate_test_repo("Neosku/aviutl2-catalog-data").is_err());
        assert!(validate_test_repo("neosku/AVIUTL2-CATALOG-DATA").is_err());
        assert!(validate_test_repo("/Neosku/aviutl2-catalog-data/").is_err());
    }

    #[test]
    fn validates_repo_format_and_accepts_user_test_repo() {
        assert_eq!(
            validate_test_repo("kanade-ak/aviutl2-catalog-data-test").unwrap(),
            "kanade-ak/aviutl2-catalog-data-test"
        );
        assert!(validate_test_repo("invalid-no-slash").is_err());
        assert!(validate_test_repo("a/b/c").is_err());
        assert!(validate_test_repo("owner/bad repo").is_err());
    }

    #[test]
    fn rejects_unsafe_repo_relative_paths() {
        assert_eq!(validate_repo_relative_path("md\\foo.md").unwrap(), "md/foo.md");
        assert_eq!(validate_repo_relative_path("index.json").unwrap(), "index.json");
        assert!(validate_repo_relative_path("").is_err());
        assert!(validate_repo_relative_path("/etc/passwd").is_err());
        assert!(validate_repo_relative_path("../escape.json").is_err());
        assert!(validate_repo_relative_path("md/../secret.md").is_err());
        assert!(validate_repo_relative_path("md//double.md").is_err());
    }

    #[test]
    fn sanitizes_branch_segments() {
        assert_eq!(sanitize_branch_segment("Author.My_Plugin!"), "author-my-plugin");
        assert_eq!(sanitize_branch_segment("日本語のみ"), "package");
    }

    #[test]
    fn kills_stalled_command_on_timeout() {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "ping -n 10 127.0.0.1 >nul"]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let err = run_command_with_timeout(cmd, None, Duration::from_millis(200), "stalled-test").unwrap_err();
        assert!(err.contains("timed out"), "unexpected error: {err}");
    }

    #[test]
    #[ignore = "Requires AVIUTL2_TEST_GH_PR_REPO and AVIUTL2_TEST_GH_PR_FILES_PATH env vars and authenticated gh CLI"]
    fn live_submit_pr_to_test_repo() {
        let repo = std::env::var("AVIUTL2_TEST_GH_PR_REPO")
            .expect("Set AVIUTL2_TEST_GH_PR_REPO=<owner>/<test-repo> to run live PR test");
        let files_path = std::env::var("AVIUTL2_TEST_GH_PR_FILES_PATH").expect("Set AVIUTL2_TEST_GH_PR_FILES_PATH");
        let files_json = std::fs::read_to_string(&files_path).expect("read files json");
        let files: Vec<GhPrFileInput> = serde_json::from_str(&files_json).expect("valid files json");
        let res = submit_catalog_pr_via_gh_sync(SubmitCatalogPrViaGhRequest {
            repo,
            base_branch: Some("main".to_string()),
            title: "[Test] Register ZipTestPlugin via Catalog Client".to_string(),
            body: "Automated E2E verification PR created by `submit_catalog_pr_via_gh`.\n\n- Format: v1 (`index.json` + `md/*.md` + `image/*`)\n- Generated from normal ZIP analyzer + xxh128".to_string(),
            branch_prefix: Some("e2e-ziptest".to_string()),
            labels: vec!["package".to_string(), "from-client".to_string()],
            files,
        })
        .expect("live PR submission should succeed");
        assert!(res.pr_url.starts_with("https://github.com/"), "unexpected pr_url: {}", res.pr_url);
        println!("LIVE_TEST_PR_URL={}", res.pr_url);
    }
}
