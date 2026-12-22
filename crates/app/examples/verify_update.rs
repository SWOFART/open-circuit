//! Verify the stable release directory before it can leave the Windows build job.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use minisign::{PublicKeyBox, SignatureBox};
use serde_json::Value;
use std::{env, error::Error, fs, io::Cursor, path::Path};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn decode(text: &str) -> Result<String> {
    Ok(String::from_utf8(STANDARD.decode(text.trim())?)?)
}

fn verify(directory: &Path, tag: &str, key: &str) -> Result<()> {
    let version = env!("CARGO_PKG_VERSION");
    if tag != format!("v{version}") || version.contains('-') {
        return Err("Expected the stable tag for this workspace".into());
    }
    let file = format!("Open-Circuit_{version}_x64-setup.exe");
    let signature = fs::read_to_string(directory.join(format!("{file}.sig")))?;
    let manifest: Value = serde_json::from_slice(&fs::read(directory.join("latest.json"))?)?;
    let url = format!("https://github.com/SWOFART/open-circuit/releases/download/{tag}/{file}");
    if manifest["version"] != version
        || manifest["platforms"]
            != serde_json::json!({
                "windows-x86_64": {"url": url, "signature": signature.trim()}
            })
    {
        return Err("The manifest does not match the stable installer".into());
    }

    let public = PublicKeyBox::from_string(&decode(key)?)?.into_public_key()?;
    let signed = SignatureBox::from_string(&decode(&signature)?)?;
    let bytes = fs::read(directory.join(file))?;
    minisign::verify(&public, &signed, Cursor::new(bytes), true, false, false)?;
    let comment = signed.trusted_comment()?;
    let mut versions = comment
        .split('\t')
        .filter_map(|field| field.strip_prefix("version:"));
    if versions.next() != Some(version) || versions.next().is_some() {
        return Err("Missing, ambiguous or mismatched signed version".into());
    }
    Ok(())
}

fn main() -> Result<()> {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    let updater = &config["plugins"]["updater"];
    if updater["requireSignedVersion"] != true {
        return Err("Signed versions must be required".into());
    }
    verify(
        Path::new("release"),
        &env::var("GITHUB_REF_NAME")?,
        updater["pubkey"].as_str().ok_or("Missing updater key")?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_matching_installer_key_version_and_manifest_pass() -> Result<()> {
        let version = env!("CARGO_PKG_VERSION");
        let tag = format!("v{version}");
        let directory = tempfile::tempdir()?;
        let root = directory.path();
        let file = format!("Open-Circuit_{version}_x64-setup.exe");
        let data = b"installer";
        let keys = minisign::KeyPair::generate_unencrypted_keypair()?;
        let public = STANDARD.encode(keys.pk.to_box()?.to_string());
        let check = || verify(root, &tag, &public);
        fs::write(root.join(&file), data)?;
        assert!(check().is_err());
        for field in [
            "version:0.0.0-invalid".to_owned(),
            String::new(),
            format!("version:{version}"),
        ] {
            let signed = minisign::sign(
                Some(&keys.pk),
                &keys.sk,
                Cursor::new(data),
                Some(&format!("timestamp:1\tfile:installer.exe\t{field}")),
                None,
            )?;
            let signature = STANDARD.encode(signed.to_string());
            fs::write(root.join(format!("{file}.sig")), &signature)?;
            let mut manifest = serde_json::json!({
                "version": version,
                "platforms": {"windows-x86_64": {
                    "url": format!("https://github.com/SWOFART/open-circuit/releases/download/{tag}/{file}"),
                    "signature": signature
                }}
            });
            let path = root.join("latest.json");
            fs::write(&path, manifest.to_string())?;
            if !field.ends_with(version) || version.contains('-') {
                assert!(check().is_err());
                continue;
            }
            check()?;
            assert!(verify(root, "bad-tag", &public).is_err());
            let other = minisign::KeyPair::generate_unencrypted_keypair()?;
            assert!(verify(root, &tag, &STANDARD.encode(other.pk.to_box()?.to_string())).is_err());
            fs::write(root.join(&file), b"changed")?;
            assert!(check().is_err());
            fs::write(root.join(&file), data)?;
            for pointer in [
                "/version",
                "/platforms/windows-x86_64/url",
                "/platforms/windows-x86_64/signature",
            ] {
                let value = manifest.pointer_mut(pointer).unwrap().take();
                fs::write(&path, manifest.to_string())?;
                assert!(check().is_err());
                *manifest.pointer_mut(pointer).unwrap() = value;
            }
        }
        Ok(())
    }
}
