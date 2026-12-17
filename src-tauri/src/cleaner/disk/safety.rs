use crate::uninstaller::safety::is_blocked_fs_path;

/// Exact root-level Windows system files that must NEVER be deleted from Disk Analyzer.
const PROTECTED_SYSTEM_FILENAMES: &[&str] = &[
    "pagefile.sys",
    "hiberfil.sys",
    "swapfile.sys",
    "dumpstack.log",
    "dumpstack.log.tmp",
    "bootmgr",
    "bootnxt",
    "ntldr",
    "ntdetect.com",
    "bootsect.bak",
    "[ntfs metadata]",
];

/// Exact directory prefixes / segments that must NEVER be deleted from Disk Analyzer.
const PROTECTED_SYSTEM_DIR_SEGMENTS: &[&str] = &[
    "\\windows",
    "\\windows\\",
    "\\system volume information",
    "\\system volume information\\",
    "\\$recycle.bin",
    "\\$recycle.bin\\",
    "\\$extend",
    "\\$extend\\",
    "\\recovery",
    "\\recovery\\",
    "\\boot",
    "\\boot\\",
    "\\perflogs",
    "\\program files\\windowsapps",
    "\\program files\\common files",
    "\\program files (x86)\\common files",
    "\\programdata\\microsoft\\windows",
    "\\programdata\\microsoft\\windows defender",
];

fn normalize_for_check(raw: &str) -> String {
    raw.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

/// Returns `true` if `path` is a critical Windows system file, system directory,
/// drive root (`C:\`), NTFS metafile (`$MFT`, `[NTFS Metadata]`), or matches Kestrel's
/// shared uninstaller safety blocklist.
///
/// Enforced in BOTH the UI (lock badge, disabled delete action) and Rust backend before
/// `trash::delete` is ever called.
pub fn is_disk_path_protected(path: &str) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return true;
    }

    let normalized = normalize_for_check(trimmed);

    // Block root paths: "/", "C:", "C:\", etc.
    if normalized.is_empty()
        || normalized == "\\"
        || (normalized.len() == 2 && normalized.ends_with(':'))
    {
        return true;
    }

    // Block synthetic NTFS metadata bucket or any direct NTFS `$` metafile at drive root.
    let file_name = normalized
        .rsplit('\\')
        .next()
        .unwrap_or(normalized.as_str());
    if PROTECTED_SYSTEM_FILENAMES.contains(&file_name) {
        return true;
    }
    if file_name.starts_with('$') && normalized.matches('\\').count() <= 1 {
        return true;
    }

    // Check critical system directory prefixes on any Windows drive (`x:\windows...`).
    if let Some(after_drive) = strip_drive_prefix(&normalized) {
        if after_drive.is_empty() {
            return true;
        }
        // Protect top-level `Program Files`, `Program Files (x86)`, `Users`, `ProgramData`
        // folders themselves (prevent accidentally trashing all installed apps or all user profiles!).
        if matches!(
            after_drive,
            "\\program files"
                | "\\program files (x86)"
                | "\\programdata"
                | "\\users"
                | "\\windows"
                | "\\system volume information"
                | "\\$recycle.bin"
                | "\\recovery"
                | "\\boot"
                | "\\documents and settings"
        ) {
            return true;
        }

        // Protect user profile root directories (`C:\Users\<name>`) from accidental bulk deletion.
        if let Some(rest) = after_drive.strip_prefix("\\users\\")
            && !rest.contains('\\')
        {
            return true;
        }

        for seg in PROTECTED_SYSTEM_DIR_SEGMENTS {
            if seg.ends_with('\\') {
                if after_drive.starts_with(seg) {
                    return true;
                }
            } else if after_drive == *seg || after_drive.starts_with(&format!("{seg}\\")) {
                return true;
            }
        }
    }

    // Also enforce Kestrel's shared Layer-1 uninstaller safety blocklist.
    is_blocked_fs_path(trimmed)
}

fn strip_drive_prefix(normalized_lower: &str) -> Option<&str> {
    let bytes = normalized_lower.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        Some(&normalized_lower[2..])
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::is_disk_path_protected;

    #[test]
    fn blocks_critical_windows_system_files_and_roots() {
        assert!(is_disk_path_protected("C:\\"));
        assert!(is_disk_path_protected("D:"));
        assert!(is_disk_path_protected("C:\\Windows"));
        assert!(is_disk_path_protected(
            "C:\\Windows\\System32\\ntoskrnl.exe"
        ));
        assert!(is_disk_path_protected("C:\\Windows\\WinSxS\\amd64_foo"));
        assert!(is_disk_path_protected("C:\\pagefile.sys"));
        assert!(is_disk_path_protected("C:\\hiberfil.sys"));
        assert!(is_disk_path_protected("C:\\swapfile.sys"));
        assert!(is_disk_path_protected("C:\\System Volume Information"));
        assert!(is_disk_path_protected("C:\\$Recycle.Bin\\S-1-5-21"));
        assert!(is_disk_path_protected("C:\\$MFT"));
        assert!(is_disk_path_protected("C:\\[NTFS Metadata]"));
        assert!(is_disk_path_protected("C:\\Program Files"));
        assert!(is_disk_path_protected("C:\\Users"));
        assert!(is_disk_path_protected("C:\\Users\\Dev"));
    }

    #[test]
    fn allows_user_data_and_third_party_subfolders() {
        assert!(!is_disk_path_protected(
            "C:\\Users\\Dev\\Downloads\\ubuntu.iso"
        ));
        assert!(!is_disk_path_protected(
            "C:\\Users\\Dev\\Videos\\recording.mp4"
        ));
        assert!(!is_disk_path_protected("D:\\Games\\Cyberpunk2077"));
        assert!(!is_disk_path_protected("D:\\Projects\\kestrel\\target"));
    }
}
