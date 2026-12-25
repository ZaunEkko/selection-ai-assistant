use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn decode(value: &str) -> Result<String, Box<dyn std::error::Error>> {
    Ok(String::from_utf8(STANDARD.decode(value.trim())?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let version = args.next().ok_or("expected release version")?;
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    if config["version"].as_str() != Some(&version) {
        return Err("version mismatch with Tauri config".into());
    }
    let key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"]
            .as_str()
            .ok_or("missing public key")?,
    )?)?;
    let mut count = 0;
    while let Some(file) = args.next() {
        let signature_path = args.next().ok_or("missing signature path")?;
        let bytes = fs::read(&file)?;
        let signature = Signature::decode(&decode(&fs::read_to_string(signature_path)?)?)?;
        key.verify(&bytes, &signature, true)?;
        let signed_version = signature
            .trusted_comment()
            .split('\t')
            .find_map(|field| field.strip_prefix("version:"));
        if signed_version != Some(version.as_str()) {
            return Err(format!("signature version mismatch for {file}").into());
        }
        count += 1;
        println!("Verified signature and version for {file}");
    }
    if count == 0 {
        return Err("no installer provided".into());
    }
    Ok(())
}
