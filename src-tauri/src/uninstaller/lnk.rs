use std::fs;
use std::path::Path;

/// Official Microsoft Shell Link (`[MS-SHLLINK]`) header size and CLSID (`00021401-0000-0000-C000-000000000046`).
const SHLLINK_HEADER_SIZE: u32 = 0x0000_004C;
const SHLLINK_CLSID: [u8; 16] = [
    0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
];

const FLAG_HAS_LINK_TARGET_ID_LIST: u32 = 0x0000_0001;
const FLAG_HAS_LINK_INFO: u32 = 0x0000_0002;
const FLAG_HAS_DARWIN_ID: u32 = 0x0000_1000;

const LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH: u32 = 0x0000_0001;
const LINK_INFO_COMMON_NETWORK_RELATIVE_LINK: u32 = 0x0000_0002;

/// Parsed result of a Windows `.lnk` Shell Link file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LnkTarget {
    /// Local drive target path (e.g. `C:\Program Files\Discord\Discord.exe`).
    LocalPath(String),
    /// Network / UNC share target (must NOT be flagged broken when offline).
    NetworkShare,
    /// Windows Installer advertised (Darwin) or virtual shell/UWP shortcut (must NOT be flagged broken).
    VirtualOrAdvertised,
}

fn read_u16_le(bytes: &[u8], offset: usize) -> Option<u16> {
    let slice = bytes.get(offset..offset.checked_add(2)?)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset.checked_add(4)?)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn read_null_terminated_ansi(bytes: &[u8], offset: usize) -> Option<String> {
    let tail = bytes.get(offset..)?;
    let end = tail.iter().position(|&b| b == 0).unwrap_or(tail.len());
    let raw = &tail[..end];
    if raw.is_empty() {
        return Some(String::new());
    }
    Some(String::from_utf8_lossy(raw).into_owned())
}

fn read_null_terminated_utf16le(bytes: &[u8], offset: usize) -> Option<String> {
    let tail = bytes.get(offset..)?;
    let mut units = Vec::new();
    for pair in tail.as_chunks::<2>().0 {
        let code = u16::from_le_bytes([pair[0], pair[1]]);
        if code == 0 {
            break;
        }
        units.push(code);
    }
    Some(String::from_utf16_lossy(&units))
}

fn join_base_and_suffix(base: &str, suffix: &str) -> String {
    let base_trimmed = base.trim_end_matches('\0').trim();
    let suffix_trimmed = suffix.trim_end_matches('\0').trim();
    if suffix_trimmed.is_empty() {
        return base_trimmed.to_string();
    }
    if base_trimmed.is_empty() {
        return suffix_trimmed.to_string();
    }
    if base_trimmed.ends_with('\\') || suffix_trimmed.starts_with('\\') {
        format!("{base_trimmed}{suffix_trimmed}")
    } else {
        format!("{base_trimmed}\\{suffix_trimmed}")
    }
}

/// Parses raw `.lnk` bytes according to `[MS-SHLLINK]` without requiring COM or Win32.
/// Returns `None` if the file is not a valid `.lnk` binary or is truncated.
pub fn parse_lnk_bytes(bytes: &[u8]) -> Option<LnkTarget> {
    if bytes.len() < 76 {
        return None;
    }
    if read_u32_le(bytes, 0)? != SHLLINK_HEADER_SIZE {
        return None;
    }
    if bytes.get(4..20)? != SHLLINK_CLSID {
        return None;
    }

    let flags = read_u32_le(bytes, 20)?;
    if (flags & FLAG_HAS_DARWIN_ID) != 0 {
        return Some(LnkTarget::VirtualOrAdvertised);
    }

    let mut cursor: usize = 76;

    // Skip LinkTargetIDList when present.
    if (flags & FLAG_HAS_LINK_TARGET_ID_LIST) != 0 {
        let id_list_size = usize::from(read_u16_le(bytes, cursor)?);
        cursor = cursor.checked_add(2)?.checked_add(id_list_size)?;
        if cursor > bytes.len() {
            return None;
        }
    }

    // Parse LinkInfo structure.
    if (flags & FLAG_HAS_LINK_INFO) == 0 {
        return Some(LnkTarget::VirtualOrAdvertised);
    }

    let link_info_size = usize::try_from(read_u32_le(bytes, cursor)?).ok()?;
    if link_info_size < 28 || cursor.checked_add(link_info_size)? > bytes.len() {
        return None;
    }
    let link_info = &bytes[cursor..cursor + link_info_size];
    let header_size = usize::try_from(read_u32_le(link_info, 4)?).ok()?;
    let info_flags = read_u32_le(link_info, 8)?;

    if (info_flags & LINK_INFO_COMMON_NETWORK_RELATIVE_LINK) != 0
        && (info_flags & LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH) == 0
    {
        return Some(LnkTarget::NetworkShare);
    }

    if (info_flags & LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH) == 0 {
        return Some(LnkTarget::VirtualOrAdvertised);
    }

    let target = if header_size >= 0x24 {
        let local_off = usize::try_from(read_u32_le(link_info, 28)?).ok()?;
        let suffix_off = usize::try_from(read_u32_le(link_info, 32)?).ok()?;
        let base = if local_off > 0 {
            read_null_terminated_utf16le(link_info, local_off)?
        } else {
            String::new()
        };
        let suffix = if suffix_off > 0 {
            read_null_terminated_utf16le(link_info, suffix_off).unwrap_or_default()
        } else {
            String::new()
        };
        join_base_and_suffix(&base, &suffix)
    } else {
        let local_off = usize::try_from(read_u32_le(link_info, 16)?).ok()?;
        let suffix_off = usize::try_from(read_u32_le(link_info, 24)?).ok()?;
        let base = if local_off > 0 {
            read_null_terminated_ansi(link_info, local_off)?
        } else {
            String::new()
        };
        let suffix = if suffix_off > 0 {
            read_null_terminated_ansi(link_info, suffix_off).unwrap_or_default()
        } else {
            String::new()
        };
        join_base_and_suffix(&base, &suffix)
    };

    if target.is_empty() {
        return Some(LnkTarget::VirtualOrAdvertised);
    }
    if target.starts_with("\\\\") {
        return Some(LnkTarget::NetworkShare);
    }
    Some(LnkTarget::LocalPath(target))
}

/// Reads and parses a `.lnk` file on disk (capped at 512 KB for safety).
pub fn parse_lnk_file(path: &Path) -> Option<LnkTarget> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 512 * 1024 {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    parse_lnk_bytes(&bytes)
}

/// Extracts the Windows drive root (e.g. `C:\`) if `target` is a local drive-letter path.
pub fn extract_local_drive_root(target: &str) -> Option<String> {
    let bytes = target.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
    {
        let drive = (bytes[0] as char).to_ascii_uppercase();
        return Some(format!("{drive}:\\"));
    }
    None
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{
        FLAG_HAS_DARWIN_ID, FLAG_HAS_LINK_INFO, LINK_INFO_COMMON_NETWORK_RELATIVE_LINK,
        LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH, LnkTarget, SHLLINK_CLSID, SHLLINK_HEADER_SIZE,
        extract_local_drive_root, parse_lnk_bytes,
    };

    fn build_header(flags: u32) -> Vec<u8> {
        let mut buf = vec![0u8; 76];
        buf[0..4].copy_from_slice(&SHLLINK_HEADER_SIZE.to_le_bytes());
        buf[4..20].copy_from_slice(&SHLLINK_CLSID);
        buf[20..24].copy_from_slice(&flags.to_le_bytes());
        buf
    }

    #[test]
    fn parses_ansi_local_path_from_lnk_binary() {
        let mut buf = build_header(FLAG_HAS_LINK_INFO);
        let base = b"C:\\Program Files\\OldApp\\app.exe\0";
        let suffix = b"\0";
        let header_size = 28u32;
        let local_off = header_size;
        let suffix_off = local_off + base.len() as u32;
        let total_size = suffix_off + suffix.len() as u32;

        buf.extend_from_slice(&total_size.to_le_bytes());
        buf.extend_from_slice(&header_size.to_le_bytes());
        buf.extend_from_slice(&LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes()); // VolumeIDOffset
        buf.extend_from_slice(&local_off.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes()); // CommonNetworkRelativeLinkOffset
        buf.extend_from_slice(&suffix_off.to_le_bytes());
        buf.extend_from_slice(base);
        buf.extend_from_slice(suffix);

        assert_eq!(
            parse_lnk_bytes(&buf),
            Some(LnkTarget::LocalPath(
                r"C:\Program Files\OldApp\app.exe".to_string()
            ))
        );

        let tmp = std::env::temp_dir().join(format!("kestrel-lnk-{}.lnk", uuid::Uuid::new_v4()));
        std::fs::write(&tmp, &buf).expect("write test lnk");
        assert_eq!(
            super::parse_lnk_file(&tmp),
            Some(LnkTarget::LocalPath(
                r"C:\Program Files\OldApp\app.exe".to_string()
            ))
        );
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn parses_unicode_local_path_with_vietnamese_characters() {
        let mut buf = build_header(FLAG_HAS_LINK_INFO);
        let path_u16: Vec<u16> = r"D:\Trò Chơi\Liên Minh\Client.exe"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let path_bytes: Vec<u8> = path_u16.iter().flat_map(|u| u.to_le_bytes()).collect();
        let header_size = 0x24u32; // 36 bytes (Unicode offsets enabled)
        let local_unicode_off = header_size;
        let total_size = local_unicode_off + path_bytes.len() as u32;

        buf.extend_from_slice(&total_size.to_le_bytes());
        buf.extend_from_slice(&header_size.to_le_bytes());
        buf.extend_from_slice(&LINK_INFO_VOLUME_ID_AND_LOCAL_BASE_PATH.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes()); // VolumeIDOffset
        buf.extend_from_slice(&0u32.to_le_bytes()); // LocalBasePathOffset
        buf.extend_from_slice(&0u32.to_le_bytes()); // CommonNetworkRelativeLinkOffset
        buf.extend_from_slice(&0u32.to_le_bytes()); // CommonPathSuffixOffset
        buf.extend_from_slice(&local_unicode_off.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes()); // CommonPathSuffixOffsetUnicode
        buf.extend_from_slice(&path_bytes);

        assert_eq!(
            parse_lnk_bytes(&buf),
            Some(LnkTarget::LocalPath(
                r"D:\Trò Chơi\Liên Minh\Client.exe".to_string()
            ))
        );
    }

    #[test]
    fn skips_msi_advertised_and_network_share_shortcuts() {
        let darwin = build_header(FLAG_HAS_LINK_INFO | FLAG_HAS_DARWIN_ID);
        assert_eq!(
            parse_lnk_bytes(&darwin),
            Some(LnkTarget::VirtualOrAdvertised)
        );

        let mut net = build_header(FLAG_HAS_LINK_INFO);
        let total_size = 28u32;
        net.extend_from_slice(&total_size.to_le_bytes());
        net.extend_from_slice(&28u32.to_le_bytes());
        net.extend_from_slice(&LINK_INFO_COMMON_NETWORK_RELATIVE_LINK.to_le_bytes());
        net.extend_from_slice(&[0u8; 16]);
        assert_eq!(parse_lnk_bytes(&net), Some(LnkTarget::NetworkShare));

        assert_eq!(
            extract_local_drive_root(r"d:\Games\foo.exe"),
            Some(r"D:\".to_string())
        );
        assert_eq!(extract_local_drive_root(r"\\nas\share\app.exe"), None);
    }
}
