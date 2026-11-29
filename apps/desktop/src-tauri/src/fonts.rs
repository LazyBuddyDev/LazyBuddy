//! User-imported TrueType files, read only through content IDs.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tauri::Manager;
const LIMIT: u64 = 64 * 1024 * 1024;
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Font {
    pub id: String,
    pub name: String,
}
pub fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn valid_ttf(data: &[u8]) -> bool {
    if data.len() < 12
        || data.len() as u64 > LIMIT
        || !matches!(&data[..4], b"\x00\x01\x00\x00" | b"true")
    {
        return false;
    }
    let count = u16::from_be_bytes([data[4], data[5]]) as usize;
    count > 0
        && count <= 512
        && data.len() >= 12 + count * 16
        && (0..count).all(|index| {
            let at = 12 + index * 16;
            let offset = u32::from_be_bytes(data[at + 8..at + 12].try_into().unwrap()) as u64;
            let size = u32::from_be_bytes(data[at + 12..at + 16].try_into().unwrap()) as u64;
            offset >= (12 + count * 16) as u64 && offset + size <= data.len() as u64
        })
}
fn directory() -> io::Result<PathBuf> {
    Ok(lazybuddy_host_control::data_dir()?.join("fonts"))
}
fn read_font(root: &Path, id: &str) -> io::Result<Vec<u8>> {
    if !valid_id(id) {
        return Err(io::Error::other("invalid font ID"));
    }
    if fs::symlink_metadata(root)?.file_type().is_symlink() {
        return Err(io::Error::other("linked font directory"));
    }
    let path = root.join(format!("{id}.ttf"));
    if fs::symlink_metadata(&path)?.file_type().is_symlink() {
        return Err(io::Error::other("linked font"));
    }
    let mut data = Vec::new();
    fs::File::open(&path)?
        .take(LIMIT + 1)
        .read_to_end(&mut data)?;
    if !valid_ttf(&data) || lazybuddy_app_updater::file_digest(&path)? != id {
        return Err(io::Error::other("invalid font file"));
    }
    Ok(data)
}
fn write_atomic(root: &Path, name: &str, data: &[u8]) -> io::Result<()> {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let temporary = root.join(format!(".import-{}-{nonce}.tmp", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)?;
    let result = (|| {
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, root.join(name))
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}
fn import(root: &Path, path: &Path) -> io::Result<Font> {
    if !path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("ttf"))
    {
        return Err(io::Error::other("TTF required"));
    }
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(LIMIT + 1)
        .read_to_end(&mut data)?;
    if !valid_ttf(&data) {
        return Err(io::Error::other("invalid TTF"));
    }
    fs::create_dir_all(root)?;
    if fs::symlink_metadata(root)?.file_type().is_symlink() {
        return Err(io::Error::other("linked font directory"));
    }
    // Hash the bounded copy, not a source file that could change after selection.
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let temporary = root.join(format!(".hash-{}-{nonce}.tmp", std::process::id()));
    write_atomic(
        root,
        temporary.file_name().unwrap().to_str().unwrap(),
        &data,
    )?;
    let digest = lazybuddy_app_updater::file_digest(&temporary);
    let _ = fs::remove_file(&temporary);
    let id = digest?;
    let name = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    let font = Font { id, name };
    let metadata = root.join(format!("{}.json", font.id));
    if metadata.exists()
        && fs::symlink_metadata(&metadata)?.len() <= 1024
        && !fs::symlink_metadata(&metadata)?.file_type().is_symlink()
        && read_font(root, &font.id).is_ok()
    {
        if let Ok(saved) = serde_json::from_slice::<Font>(&fs::read(metadata)?) {
            if saved.id == font.id
                && saved.name.len() <= 320
                && !saved.name.chars().any(char::is_control)
            {
                return Ok(saved);
            }
        }
    }
    write_atomic(root, &format!("{}.ttf", font.id), &data)?;
    write_atomic(
        root,
        &format!("{}.json", font.id),
        &serde_json::to_vec(&font)?,
    )?;
    Ok(font)
}
#[tauri::command]
pub async fn fonts_list() -> Result<Vec<Font>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let root = directory()?;
        let mut fonts = Vec::new();
        if !root.exists() {
            return Ok(fonts);
        }
        if fs::symlink_metadata(&root)?.file_type().is_symlink() {
            return Err(io::Error::other("linked font directory"));
        }
        for entry in fs::read_dir(&root)? {
            let path = entry?.path();
            if path.extension().is_none_or(|s| s != "json")
                || fs::symlink_metadata(&path)?.len() > 1024
                || fs::symlink_metadata(&path)?.file_type().is_symlink()
            {
                continue;
            }
            if let Ok(font) = serde_json::from_slice::<Font>(&fs::read(&path)?) {
                if valid_id(&font.id)
                    && path
                        .file_stem()
                        .is_some_and(|name| name == font.id.as_str())
                    && font.name.len() <= 320
                    && !font.name.chars().any(char::is_control)
                    && root.join(format!("{}.ttf", font.id)).is_file()
                {
                    fonts.push(font)
                }
            }
        }
        fonts.sort_by(|a, b| a.name.cmp(&b.name));
        Ok::<_, io::Error>(fonts)
    })
    .await
    .map_err(|_| "字体列表读取失败")?
    .map_err(|_| "字体列表读取失败".into())
}
#[tauri::command]
pub async fn font_read(id: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_font(&directory()?, &id).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| "字体读取失败")?
    .map_err(|_| "字体不存在或已损坏，请重新导入".into())
}
#[tauri::command]
pub async fn font_import(app: tauri::AppHandle) -> Result<Option<Font>, String> {
    let active = || {
        let model = app.state::<std::sync::Mutex<crate::Model>>();
        let model = model.lock().unwrap();
        model.view.visible && model.view.section == crate::Section::Settings && !model.account_page
    };
    if !active() {
        return Err("请在系统设置中导入字体".into());
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = handle
            .get_webview_window("main")
            .ok_or("窗口未就绪".into())
            .and_then(|window| crate::platform::pick_font(&window));
        let _ = tx.send(result);
    })
    .map_err(|_| "字体选择失败")?;
    let path = rx.await.map_err(|_| "字体选择失败")??;
    if !active() {
        return Ok(None);
    }
    let Some(path) = path else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || import(&directory()?, Path::new(&path)).map(Some))
        .await
        .map_err(|_| "字体导入失败")?
        .map_err(|_| "字体导入失败，请选择有效的TTF文件（最大64MB）".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imported_copy_survives_source_removal_and_rejects_tampering() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tmp")
            .join(format!("qa-font-store-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let source = root.join("sample.ttf");
        let library = root.join("fonts");
        let mut bytes = vec![0; 32];
        bytes[..4].copy_from_slice(&[0, 1, 0, 0]);
        bytes[4..6].copy_from_slice(&1u16.to_be_bytes());
        bytes[12..16].copy_from_slice(b"head");
        bytes[20..24].copy_from_slice(&28u32.to_be_bytes());
        bytes[24..28].copy_from_slice(&4u32.to_be_bytes());
        fs::write(&source, &bytes).unwrap();
        let first = import(&library, &source).unwrap();
        let again = import(&library, &source).unwrap();
        assert_eq!(first.id, again.id);
        fs::write(library.join(format!("{}.json", first.id)), b"damaged").unwrap();
        assert_eq!(import(&library, &source).unwrap().id, first.id);
        fs::remove_file(&source).unwrap();
        assert_eq!(read_font(&library, &first.id).unwrap(), bytes);
        fs::write(library.join(format!("{}.ttf", first.id)), b"damaged").unwrap();
        assert!(read_font(&library, &first.id).is_err());
        assert!(read_font(&library, "../outside").is_err());
        fs::write(&source, b"bad").unwrap();
        assert!(import(&library, &source).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn font_ids_and_ttf_tables_are_bounded() {
        assert!(valid_id(&"a".repeat(64)));
        assert!(!valid_id("../private"));
        assert!(!valid_ttf(b"not a font"));
        let mut data = vec![0; 32];
        data[..4].copy_from_slice(&[0, 1, 0, 0]);
        data[4..6].copy_from_slice(&1u16.to_be_bytes());
        data[12..16].copy_from_slice(b"head");
        data[20..24].copy_from_slice(&28u32.to_be_bytes());
        data[24..28].copy_from_slice(&4u32.to_be_bytes());
        assert!(valid_ttf(&data));
        data[24..28].copy_from_slice(&100u32.to_be_bytes());
        assert!(!valid_ttf(&data));
    }
}
