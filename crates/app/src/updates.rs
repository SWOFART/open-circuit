//! Application updates (docs/contracts/stage-18-distribution.md section 6).
//!
//! The web view never sees a URL or a file: it can only ask the application to **check** for a
//! newer version and to **install the one the last check found**. The check reads one static
//! `latest.json` from the endpoint of the configuration; the installer it names is downloaded
//! and verified against the public key embedded in the configuration before anything is run. Every
//! failure leaves the installed application exactly as it was and gives a plain message; the raw
//! error text of a library is never shown.
//!
//! This module belongs to the binary, not to the library, so the library keeps its property of
//! having no dependency on Tauri.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterBuilder, UpdaterExt};

/// What the last check found: the update that **Install** applies, if any.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

impl PendingUpdate {
    fn clear(&self) {
        *self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    }
}

/// Why a check or an install did not happen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateFailure {
    /// No network, or the endpoint cannot be reached.
    Unreachable,
    /// The answer is not a valid update file, or lacks a required field or this platform.
    InvalidResponse,
    /// The download does not match its signature: a wrong key, an altered installer or signature.
    SignatureInvalid,
    /// The download failed or was cut short.
    DownloadFailed,
    /// The installer could not be started.
    InstallFailed,
    /// Install was asked for with no update found by a check.
    NothingToInstall,
}

impl UpdateFailure {
    /// The plain message the interface shows.
    pub fn message(self) -> &'static str {
        match self {
            Self::Unreachable => "Could not reach the update server.",
            Self::InvalidResponse => "The update server gave an answer that is not valid.",
            Self::SignatureInvalid => {
                "The update did not pass its signature check, so it was not installed."
            }
            Self::DownloadFailed => "The update could not be downloaded.",
            Self::InstallFailed => "The update installer could not be started.",
            Self::NothingToInstall => "There is no update to install. Check for updates first.",
        }
    }
}

/// The answer of a check.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateCheck {
    /// The running version is the newest.
    UpToDate,
    /// A newer version exists.
    #[serde(rename_all = "camelCase")]
    Available {
        version: String,
        current_version: String,
        notes: Option<String>,
        date: Option<String>,
    },
    /// The check did not complete; the application is unchanged.
    Failed {
        reason: UpdateFailure,
        message: String,
    },
}

impl UpdateCheck {
    fn failed(reason: UpdateFailure) -> Self {
        Self::Failed {
            reason,
            message: reason.message().to_string(),
        }
    }
}

/// The failure of the step that asked the server for the update file.
fn check_failure(error: &Error) -> UpdateFailure {
    match error {
        Error::Reqwest(source) if source.is_connect() || source.is_timeout() => {
            UpdateFailure::Unreachable
        }
        Error::ReleaseNotFound | Error::Network(_) | Error::Io(_) => UpdateFailure::Unreachable,
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => UpdateFailure::SignatureInvalid,
        _ => UpdateFailure::InvalidResponse,
    }
}

/// The failure of the step that downloads and verifies the installer.
fn download_failure(error: &Error) -> UpdateFailure {
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => UpdateFailure::SignatureInvalid,
        _ => UpdateFailure::DownloadFailed,
    }
}

/// Asks the server of `builder` for a newer version.
pub async fn check_with(builder: UpdaterBuilder, pending: &PendingUpdate) -> UpdateCheck {
    // An earlier offer is dropped first: whatever this check finds, or fails to find, is the only
    // thing Install may apply afterwards.
    pending.clear();
    let updater = match builder.build() {
        Ok(updater) => updater,
        Err(error) => return UpdateCheck::failed(check_failure(&error)),
    };
    let found = match updater.check().await {
        Ok(found) => found,
        Err(error) => return UpdateCheck::failed(check_failure(&error)),
    };

    let mut slot = pending
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    match found {
        None => {
            *slot = None;
            UpdateCheck::UpToDate
        }
        Some(update) => {
            let answer = UpdateCheck::Available {
                version: update.version.clone(),
                current_version: update.current_version.clone(),
                notes: update.body.clone(),
                date: update.date.map(|date| date.to_string()),
            };
            *slot = Some(update);
            answer
        }
    }
}

/// Downloads the pending update and checks its signature, without installing it. Returns the
/// verified installer.
pub async fn download_pending(pending: &PendingUpdate) -> Result<(Update, Vec<u8>), UpdateFailure> {
    let update = pending
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
        .ok_or(UpdateFailure::NothingToInstall)?;
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| download_failure(&error))?;
    Ok((update, bytes))
}

/// Checks for a newer version. A failure is an answer, not an error: the interface shows it.
#[tauri::command]
pub async fn check_for_update<R: Runtime>(
    app: AppHandle<R>,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateCheck, String> {
    Ok(check_with(app.updater_builder(), &pending).await)
}

/// Installs the update the last check found: downloads it, verifies its signature, and starts the
/// installer, which closes the application. The interface has asked the user to save first.
#[tauri::command]
pub async fn install_update<R: Runtime>(
    pending: State<'_, PendingUpdate>,
    // Not used: it only fixes the runtime the command is generic over.
    _app: AppHandle<R>,
) -> Result<(), UpdateFailureReport> {
    let (update, bytes) = download_pending(&pending)
        .await
        .map_err(UpdateFailureReport::from)?;
    update
        .install(bytes)
        .map_err(|_| UpdateFailureReport::from(UpdateFailure::InstallFailed))
}

/// A failed install as the interface receives it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct UpdateFailureReport {
    pub reason: UpdateFailure,
    pub message: String,
}

impl From<UpdateFailure> for UpdateFailureReport {
    fn from(reason: UpdateFailure) -> Self {
        Self {
            reason,
            message: reason.message().to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{Shutdown, TcpListener};
    use std::sync::Arc;
    use std::thread;

    use base64::Engine as _;

    // A local update server and a key pair made for each test. Nothing here is a real key: a pair
    // lives in memory and is thrown away, so no secret is in the repository.

    struct Keys {
        public_base64: String,
        secret: minisign::SecretKey,
        public: minisign::PublicKey,
    }

    fn keys() -> Keys {
        let pair = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let public_text = pair.pk.to_box().unwrap().to_string();
        Keys {
            public_base64: base64::engine::general_purpose::STANDARD.encode(public_text),
            secret: pair.sk,
            public: pair.pk,
        }
    }

    /// The `signature` field of `latest.json`: the base64 of the text of the `.sig` file, with the
    /// trusted comment the Tauri CLI writes (`version:` among tab-separated fields).
    fn signature_of(keys: &Keys, bytes: &[u8], version: &str) -> String {
        signature_with_comment(
            keys,
            bytes,
            &format!("timestamp:1	file:installer.exe	version:{version}"),
        )
    }

    fn signature_with_comment(keys: &Keys, bytes: &[u8], trusted_comment: &str) -> String {
        let signature = minisign::sign(
            Some(&keys.public),
            &keys.secret,
            std::io::Cursor::new(bytes),
            Some(trusted_comment),
            Some("test"),
        )
        .unwrap();
        base64::engine::general_purpose::STANDARD.encode(signature.to_string())
    }

    /// What the server sends for a path.
    enum Reply {
        Body(Vec<u8>),
        /// A body cut short: the header promises more bytes than are sent.
        Truncated {
            promised: usize,
            sent: Vec<u8>,
        },
        Status(u16),
    }

    /// Serves `answer(base_url, path)` on a local port and returns the base URL.
    fn serve(answer: impl Fn(&str, &str) -> Reply + Send + Sync + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let answer = Arc::new(answer);
        let served = base.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let answer = Arc::clone(&answer);
                let base = served.clone();
                thread::spawn(move || {
                    let mut request = [0u8; 4096];
                    let read = stream.read(&mut request).unwrap_or(0);
                    let head = String::from_utf8_lossy(&request[..read]).to_string();
                    let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let bytes = match answer(&base, &path) {
                        Reply::Body(body) => {
                            let mut out = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                body.len()
                            )
                            .into_bytes();
                            out.extend(body);
                            out
                        }
                        Reply::Truncated { promised, sent } => {
                            let mut out = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {promised}\r\nConnection: close\r\n\r\n"
                            )
                            .into_bytes();
                            out.extend(sent);
                            out
                        }
                        Reply::Status(code) => format!(
                            "HTTP/1.1 {code} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        )
                        .into_bytes(),
                    };
                    let _ = stream.write_all(&bytes);
                    let _ = stream.flush();
                    let _ = stream.shutdown(Shutdown::Both);
                });
            }
        });
        base
    }

    fn manifest(version: &str, signature: &str, installer_url: &str) -> Vec<u8> {
        serde_json::json!({
            "version": version,
            "notes": "What changed.",
            "pub_date": "2026-12-01T00:00:00Z",
            "platforms": { "windows-x86_64": { "signature": signature, "url": installer_url } }
        })
        .to_string()
        .into_bytes()
    }

    /// A server whose `latest.json` names `version` and an installer of its own, signed as given.
    fn update_server(version: &str, signature: String, served_installer: Vec<u8>) -> String {
        let version = version.to_string();
        serve(move |base, path| {
            if path == "/latest.json" {
                Reply::Body(manifest(
                    &version,
                    &signature,
                    &format!("{base}/installer.exe"),
                ))
            } else {
                Reply::Body(served_installer.clone())
            }
        })
    }

    /// An app whose updater is configured for `base` and `public_key`. The flag that lets it use
    /// the plain-text local server exists in this test only; the shipped configuration has none.
    fn app_for(base: &str, public_key: &str) -> tauri::App<tauri::test::MockRuntime> {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".to_string(),
            serde_json::json!({
                "pubkey": public_key,
                "endpoints": [format!("{base}/latest.json")],
                "requireSignedVersion": true,
                "dangerousInsecureTransportProtocol": true
            }),
        );
        tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap()
    }

    fn check(base: &str, public_key: &str) -> (UpdateCheck, PendingUpdate) {
        let app = app_for(base, public_key);
        let pending = PendingUpdate::default();
        let builder = app.updater_builder().target("windows-x86_64");
        let answer = tauri::async_runtime::block_on(check_with(builder, &pending));
        (answer, pending)
    }

    fn failed(answer: &UpdateCheck) -> UpdateFailure {
        match answer {
            UpdateCheck::Failed { reason, .. } => *reason,
            other => panic!("expected a failure, got {other:?}"),
        }
    }

    fn download(pending: &PendingUpdate) -> Result<Vec<u8>, UpdateFailure> {
        tauri::async_runtime::block_on(download_pending(pending)).map(|(_, bytes)| bytes)
    }

    #[test]
    fn a_newer_version_is_offered_with_its_notes_and_kept_for_install() {
        let keys = keys();
        let installer = b"the new installer".to_vec();
        let base = update_server(
            "99.0.0",
            signature_of(&keys, &installer, "99.0.0"),
            installer,
        );

        let (answer, pending) = check(&base, &keys.public_base64);

        match answer {
            UpdateCheck::Available {
                version,
                notes,
                current_version,
                ..
            } => {
                assert_eq!(version, "99.0.0");
                assert_eq!(notes.as_deref(), Some("What changed."));
                assert!(!current_version.is_empty());
            }
            other => panic!("expected an update, got {other:?}"),
        }
        assert!(pending.0.lock().unwrap().is_some());
    }

    #[test]
    fn the_downloaded_installer_is_the_signed_one() {
        let keys = keys();
        let installer = b"the new installer".to_vec();
        let base = update_server(
            "99.0.0",
            signature_of(&keys, &installer, "99.0.0"),
            installer.clone(),
        );
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Ok(installer));
    }

    #[test]
    fn a_version_that_is_not_newer_is_not_offered_and_clears_an_earlier_offer() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let newer = update_server(
            "99.0.0",
            signature_of(&keys, &installer, "99.0.0"),
            installer.clone(),
        );
        let (_, pending) = check(&newer, &keys.public_base64);
        assert!(pending.0.lock().unwrap().is_some());

        let app = app_for(&newer, &keys.public_base64);
        let current = app.package_info().version.to_string();
        let same = update_server(
            &current,
            signature_of(&keys, &installer, &current),
            installer,
        );
        let app = app_for(&same, &keys.public_base64);
        let builder = app.updater_builder().target("windows-x86_64");
        let answer = tauri::async_runtime::block_on(check_with(builder, &pending));

        assert_eq!(answer, UpdateCheck::UpToDate);
        assert!(pending.0.lock().unwrap().is_none());
    }

    #[test]
    fn an_older_version_is_never_offered() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let base = update_server(
            "0.0.0-alpha.1",
            signature_of(&keys, &installer, "0.0.0-alpha.1"),
            installer,
        );

        assert_eq!(check(&base, &keys.public_base64).0, UpdateCheck::UpToDate);
    }

    #[test]
    fn an_unreachable_endpoint_is_reported_and_changes_nothing() {
        let closed = {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", listener.local_addr().unwrap())
        };

        let (answer, pending) = check(&closed, "unused");

        assert_eq!(failed(&answer), UpdateFailure::Unreachable);
        assert!(pending.0.lock().unwrap().is_none());
    }

    #[test]
    fn a_missing_update_file_is_reported() {
        let base = serve(|_, _| Reply::Status(404));

        assert_eq!(
            failed(&check(&base, "unused").0),
            UpdateFailure::Unreachable
        );
    }

    #[test]
    fn an_answer_that_is_not_valid_json_is_reported() {
        let base = serve(|_, _| Reply::Body(b"this is not json".to_vec()));

        assert_eq!(
            failed(&check(&base, "unused").0),
            UpdateFailure::InvalidResponse
        );
    }

    #[test]
    fn an_update_file_with_a_missing_field_or_platform_is_reported() {
        let no_version = serve(|_, _| {
            Reply::Body(
                serde_json::json!({ "platforms": { "windows-x86_64": { "signature": "x", "url": "http://x/y" } } })
                    .to_string()
                    .into_bytes(),
            )
        });
        let no_platform = serve(|_, _| {
            Reply::Body(
                serde_json::json!({ "version": "99.0.0", "platforms": {} })
                    .to_string()
                    .into_bytes(),
            )
        });

        assert_eq!(
            failed(&check(&no_version, "unused").0),
            UpdateFailure::InvalidResponse
        );
        assert_eq!(
            failed(&check(&no_platform, "unused").0),
            UpdateFailure::InvalidResponse
        );
    }

    #[test]
    fn an_installer_signed_with_another_key_does_not_pass() {
        let ours = keys();
        let theirs = keys();
        let installer = b"installer".to_vec();
        let base = update_server(
            "99.0.0",
            signature_of(&theirs, &installer, "99.0.0"),
            installer,
        );
        let (_, pending) = check(&base, &ours.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
    }

    #[test]
    fn an_altered_installer_does_not_pass() {
        let keys = keys();
        let signed = b"the installer that was signed".to_vec();
        let served = b"the installer that was signed, and more".to_vec();
        let base = update_server("99.0.0", signature_of(&keys, &signed, "99.0.0"), served);
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
    }

    #[test]
    fn a_garbled_signature_does_not_pass() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let mut signature = signature_of(&keys, &installer, "99.0.0");
        signature.replace_range(40..44, "AAAA");
        let base = update_server("99.0.0", signature, installer);
        let (answer, pending) = check(&base, &keys.public_base64);

        // The check may already refuse a signature it cannot read; otherwise the download does.
        match answer {
            UpdateCheck::Available { .. } => {
                assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
            }
            other => assert_eq!(failed(&other), UpdateFailure::SignatureInvalid),
        }
    }

    /// A signature that decodes cleanly but is not the signature of this installer: one character
    /// of the signature line is changed and the file is encoded again.
    #[test]
    fn a_signature_that_decodes_but_does_not_match_does_not_pass() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let text = String::from_utf8(
            base64::engine::general_purpose::STANDARD
                .decode(signature_of(&keys, &installer, "99.0.0"))
                .unwrap(),
        )
        .unwrap();
        let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
        let swapped = if lines[1].as_bytes()[20] == b'A' {
            "B"
        } else {
            "A"
        };
        lines[1].replace_range(20..21, swapped);
        let altered = base64::engine::general_purpose::STANDARD.encode(lines.join(
            "
",
        ));
        let base = update_server("99.0.0", altered, installer);
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
    }

    /// The update file is not signed, so its version must be bound to the signature: an old
    /// installer signed for 1.0.0 cannot be announced as 99.0.0 (a downgrade).
    #[test]
    fn an_installer_signed_for_another_version_than_announced_does_not_pass() {
        let keys = keys();
        let installer = b"an old installer".to_vec();
        let base = update_server(
            "99.0.0",
            signature_of(&keys, &installer, "1.0.0"),
            installer,
        );
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
    }

    #[test]
    fn a_signature_that_names_no_version_does_not_pass() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let signature = signature_with_comment(&keys, &installer, "timestamp:1	file:installer.exe");
        let base = update_server("99.0.0", signature, installer);
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::SignatureInvalid));
    }

    #[test]
    fn a_failed_check_drops_an_earlier_offer() {
        let keys = keys();
        let installer = b"installer".to_vec();
        let base = update_server(
            "99.0.0",
            signature_of(&keys, &installer, "99.0.0"),
            installer,
        );
        let (_, pending) = check(&base, &keys.public_base64);
        assert!(pending.0.lock().unwrap().is_some());

        let closed = {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", listener.local_addr().unwrap())
        };
        let app = app_for(&closed, &keys.public_base64);
        let builder = app.updater_builder().target("windows-x86_64");
        let answer = tauri::async_runtime::block_on(check_with(builder, &pending));

        assert_eq!(failed(&answer), UpdateFailure::Unreachable);
        assert_eq!(download(&pending), Err(UpdateFailure::NothingToInstall));
    }

    #[test]
    fn a_download_that_is_cut_short_is_reported() {
        let keys = keys();
        let installer = b"a long enough installer".to_vec();
        let signature = signature_of(&keys, &installer, "99.0.0");
        let base = serve(move |base, path| {
            if path == "/latest.json" {
                Reply::Body(manifest(
                    "99.0.0",
                    &signature,
                    &format!("{base}/installer.exe"),
                ))
            } else {
                Reply::Truncated {
                    promised: 1000,
                    sent: b"a long".to_vec(),
                }
            }
        });
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::DownloadFailed));
    }

    #[test]
    fn a_download_that_the_server_refuses_is_reported() {
        let keys = keys();
        let signature = signature_of(&keys, b"installer", "99.0.0");
        let base = serve(move |base, path| {
            if path == "/latest.json" {
                Reply::Body(manifest(
                    "99.0.0",
                    &signature,
                    &format!("{base}/installer.exe"),
                ))
            } else {
                Reply::Status(500)
            }
        });
        let (_, pending) = check(&base, &keys.public_base64);

        assert_eq!(download(&pending), Err(UpdateFailure::DownloadFailed));
    }

    #[test]
    fn install_without_a_found_update_is_refused() {
        assert_eq!(
            download(&PendingUpdate::default()),
            Err(UpdateFailure::NothingToInstall)
        );
    }

    #[test]
    fn every_failure_has_a_plain_message_with_no_library_text() {
        for reason in [
            UpdateFailure::Unreachable,
            UpdateFailure::InvalidResponse,
            UpdateFailure::SignatureInvalid,
            UpdateFailure::DownloadFailed,
            UpdateFailure::InstallFailed,
            UpdateFailure::NothingToInstall,
        ] {
            let message = reason.message();
            assert!(message.ends_with('.') && message.len() > 20, "{message}");
            assert!(!message.contains("reqwest") && !message.contains("minisign"));
        }
    }

    /// The configuration the application ships with: the update file comes from GitHub over https,
    /// no insecure setting is on, and the public key is the one of the owner's update key pair.
    #[test]
    fn the_shipped_configuration_is_secure() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];

        let endpoints = updater["endpoints"].as_array().expect("endpoints");
        assert_eq!(endpoints.len(), 1);
        assert_eq!(
            endpoints[0],
            "https://github.com/SWOFART/open-circuit/releases/latest/download/latest.json"
        );
        // The update file is not signed: its version must be bound to the installer's signature.
        assert_eq!(updater["requireSignedVersion"], true);
        for key in [
            "dangerousInsecureTransportProtocol",
            "dangerousAcceptInvalidCerts",
            "dangerousAcceptInvalidHostnames",
            "allowDowngrades",
        ] {
            assert!(updater.get(key).is_none(), "{key} must not be set");
        }

        let decoded = base64::engine::general_purpose::STANDARD
            .decode(updater["pubkey"].as_str().expect("pubkey"))
            .unwrap();
        let text = String::from_utf8(decoded).unwrap();
        assert!(text.starts_with("untrusted comment: minisign public key"));
        // Never a secret key.
        assert!(!text.to_lowercase().contains("secret"));
    }

    /// The web view can only call the two commands of this module: no permission of the updater
    /// plugin is granted to it, so it cannot name a URL or a file.
    #[test]
    fn the_web_view_has_no_permission_of_the_updater_plugin() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        for permission in capability["permissions"].as_array().expect("permissions") {
            let name = permission.as_str().unwrap_or_default();
            assert!(!name.starts_with("updater:"), "{name} must not be granted");
        }
    }
}
