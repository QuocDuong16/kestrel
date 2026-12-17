//! Cross-platform Linux/macOS mock volumes and realistic sample `DiskArena`
//! so `cargo test` and `npm run tauri dev` work smoothly on Linux.

use std::sync::{Mutex, OnceLock};

use super::arena::DiskArena;
use super::types::{
    DriveVolumeInfo, DuplicateFileItem, DuplicateGroup, DuplicateScanResult, EmptyRecycleBinResult,
    FileCategory, RecycleBinInfo,
};

static MOCK_RECYCLE_BIN: OnceLock<Mutex<RecycleBinInfo>> = OnceLock::new();

fn recycle_bin_store() -> &'static Mutex<RecycleBinInfo> {
    MOCK_RECYCLE_BIN.get_or_init(|| {
        Mutex::new(RecycleBinInfo {
            size_bytes: 1_840_000_000,
            item_count: 14,
        })
    })
}

pub fn get_recycle_bin_info_mock() -> RecycleBinInfo {
    recycle_bin_store()
        .lock()
        .map(|g| g.clone())
        .unwrap_or(RecycleBinInfo {
            size_bytes: 0,
            item_count: 0,
        })
}

pub fn empty_recycle_bin_mock() -> Result<EmptyRecycleBinResult, String> {
    let mut guard = recycle_bin_store()
        .lock()
        .map_err(|_| "Mock Recycle Bin lock poisoned".to_string())?;
    let freed_bytes = guard.size_bytes;
    let removed_items = guard.item_count;
    guard.size_bytes = 0;
    guard.item_count = 0;
    Ok(EmptyRecycleBinResult {
        freed_bytes,
        removed_items,
    })
}

pub fn add_mock_recycle_bin_bytes(bytes: u64, items: usize) {
    if let Ok(mut guard) = recycle_bin_store().lock() {
        guard.size_bytes = guard.size_bytes.saturating_add(bytes);
        guard.item_count = guard.item_count.saturating_add(items);
    }
}

pub fn list_disk_volumes_mock() -> Vec<DriveVolumeInfo> {
    vec![
        DriveVolumeInfo {
            root_path: "C:\\".to_string(),
            drive_letter: "C:".to_string(),
            label: "Windows SSD".to_string(),
            filesystem: "NTFS".to_string(),
            drive_type: "fixed".to_string(),
            total_bytes: 512_000_000_000,
            used_bytes: 286_400_000_000,
            free_bytes: 225_600_000_000,
            used_percent: 55.9,
            supports_mft: true,
        },
        DriveVolumeInfo {
            root_path: "D:\\".to_string(),
            drive_letter: "D:".to_string(),
            label: "Data & Games".to_string(),
            filesystem: "NTFS".to_string(),
            drive_type: "fixed".to_string(),
            total_bytes: 1_000_000_000_000,
            used_bytes: 612_000_000_000,
            free_bytes: 388_000_000_000,
            used_percent: 61.2,
            supports_mft: true,
        },
    ]
}

pub fn build_mock_drive_arena(scan_id: String, root_path: &str) -> DiskArena {
    let is_d = root_path.to_ascii_uppercase().starts_with('D');
    let (total_drive, used_drive, root_label) = if is_d {
        (1_000_000_000_000u64, 612_000_000_000u64, "D:\\")
    } else {
        (512_000_000_000u64, 286_400_000_000u64, "C:\\")
    };

    let mut arena = DiskArena::new(
        scan_id,
        root_label.to_string(),
        "ntfs_mft".to_string(),
        None,
        Some(total_drive),
        Some(used_drive),
        '\\',
    );
    arena.elapsed_ms = 1480;
    let root = arena.root_id;
    let now = 1_776_000_000i64;

    if is_d {
        let games = arena.push_node(root, "Games", true, 0, 0, now, false);
        let cp = arena.push_node(games, "Cyberpunk 2077", true, 0, 0, now, false);
        arena.push_node(
            cp,
            "basegame_4_gamedata.pak",
            false,
            48_200_000_000,
            48_200_000_000,
            now - 86_400,
            false,
        );
        arena.push_node(
            cp,
            "audio_2_soundbanks.pak",
            false,
            16_900_000_000,
            16_900_000_000,
            now - 86_400,
            false,
        );
        let footage = arena.push_node(root, "4K Footage", true, 0, 0, now, false);
        arena.push_node(
            footage,
            "travel-vlog-master.mp4",
            false,
            24_600_000_000,
            24_600_000_000,
            now - 3_600,
            false,
        );
        arena.push_node(
            footage,
            "b-roll-drone-raw.mov",
            false,
            14_200_000_000,
            14_200_000_000,
            now - 7_200,
            false,
        );
        let backups = arena.push_node(root, "Backups", true, 0, 0, now, false);
        arena.push_node(
            backups,
            "windows-11-24h2.iso",
            false,
            6_450_000_000,
            6_450_000_000,
            now - 172_800,
            false,
        );
        arena.push_node(
            backups,
            "workspace-archive-2026.7z",
            false,
            11_800_000_000,
            11_800_000_000,
            now - 259_200,
            false,
        );
    } else {
        let users = arena.push_node(root, "Users", true, 0, 0, now, false);
        let dev = arena.push_node(users, "Dev", true, 0, 0, now, false);

        let downloads = arena.push_node(dev, "Downloads", true, 0, 0, now, false);
        arena.push_node(
            downloads,
            "ubuntu-26.04.1-desktop-amd64.iso",
            false,
            6_040_000_000,
            6_040_000_000,
            now - 3_600,
            false,
        );
        arena.push_node(
            downloads,
            "screen-capture-demo-4k.mp4",
            false,
            3_420_000_000,
            3_420_000_000,
            now - 14_400,
            false,
        );
        arena.push_node(
            downloads,
            "design-assets-pack.zip",
            false,
            1_950_000_000,
            1_950_000_000,
            now - 86_400,
            false,
        );

        let videos = arena.push_node(dev, "Videos", true, 0, 0, now, false);
        arena.push_node(
            videos,
            "kestrel-launch-trailer.mkv",
            false,
            8_750_000_000,
            8_750_000_000,
            now - 43_200,
            false,
        );
        arena.push_node(
            videos,
            "stream-highlight-09.mp4",
            false,
            4_180_000_000,
            4_180_000_000,
            now - 90_000,
            false,
        );

        let workspace = arena.push_node(dev, "Workspace", true, 0, 0, now, false);
        let kestrel = arena.push_node(workspace, "kestrel", true, 0, 0, now, false);
        let target = arena.push_node(kestrel, "target", true, 0, 0, now, false);
        arena.push_node(
            target,
            "kestrel-debug-symbols.pdb",
            false,
            2_890_000_000,
            2_890_000_000,
            now - 600,
            false,
        );
        arena.push_node(
            target,
            "deps-bundle.rlib",
            false,
            1_640_000_000,
            1_640_000_000,
            now - 600,
            false,
        );

        let appdata = arena.push_node(dev, "AppData", true, 0, 0, now, false);
        let local = arena.push_node(appdata, "Local", true, 0, 0, now, false);
        let docker = arena.push_node(local, "Docker", true, 0, 0, now, false);
        arena.push_node(
            docker,
            "ext4.vhdx",
            false,
            18_400_000_000,
            18_400_000_000,
            now - 1_200,
            false,
        );

        let program_files = arena.push_node(root, "Program Files", true, 0, 0, now, false);
        let steam = arena.push_node(program_files, "Steam", true, 0, 0, now, false);
        arena.push_node(
            steam,
            "elden-ring-data.pak",
            false,
            22_500_000_000,
            22_500_000_000,
            now - 432_000,
            false,
        );

        let windows = arena.push_node(root, "Windows", true, 0, 0, now, false);
        let winsxs = arena.push_node(windows, "WinSxS", true, 0, 0, now, false);
        arena.push_node(
            winsxs,
            "ntoskrnl.exe",
            false,
            14_200_000_000,
            14_200_000_000,
            now - 864_000,
            false,
        );
        arena.push_node(
            winsxs,
            "ntoskrnl-hardlink.exe",
            false,
            0,
            14_200_000_000,
            now - 864_000,
            true,
        );
        let system32 = arena.push_node(windows, "System32", true, 0, 0, now, false);
        arena.push_node(
            system32,
            "shell32.dll",
            false,
            6_800_000_000,
            6_800_000_000,
            now - 864_000,
            false,
        );

        arena.push_node(
            root,
            "pagefile.sys",
            false,
            16_000_000_000,
            16_000_000_000,
            now,
            false,
        );
        arena.push_node(
            root,
            "hiberfil.sys",
            false,
            12_800_000_000,
            12_800_000_000,
            now,
            false,
        );

        let meta = arena.push_node(root, "[NTFS Metadata]", true, 0, 0, now, false);
        arena.push_node(meta, "$MFT", false, 780_000_000, 780_000_000, now, false);
        arena.push_node(meta, "$LogFile", false, 67_108_864, 67_108_864, now, false);
    }

    arena.finalize();
    arena
}

pub fn find_mock_duplicates(arena: &DiskArena, min_bytes: u64) -> DuplicateScanResult {
    let mut groups = Vec::new();
    let iso_1 = "C:\\Users\\Dev\\Downloads\\ubuntu-26.04.1-desktop-amd64.iso";
    let iso_2 = "C:\\Users\\Dev\\Videos\\ubuntu-26.04.1-desktop-amd64 (copy).iso";
    let vid_1 = "C:\\Users\\Dev\\Videos\\stream-highlight-09.mp4";
    let vid_2 = "C:\\Users\\Dev\\Downloads\\stream-highlight-09-backup.mp4";

    if 6_040_000_000 >= min_bytes {
        let still_exists = !arena
            .search_files("ubuntu-26.04.1", 0, None, None, None, 5)
            .is_empty();
        if still_exists {
            groups.push(DuplicateGroup {
                hash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
                    .to_string(),
                size_bytes: 6_040_000_000,
                wasted_bytes: 6_040_000_000,
                extension: "iso".to_string(),
                category: FileCategory::DiskImage,
                files: vec![
                    DuplicateFileItem {
                        node_id: 1001,
                        name: "ubuntu-26.04.1-desktop-amd64.iso".to_string(),
                        full_path: iso_1.to_string(),
                        modified_epoch_secs: 1_775_996_400,
                        recommended_keep: true,
                    },
                    DuplicateFileItem {
                        node_id: 1002,
                        name: "ubuntu-26.04.1-desktop-amd64 (copy).iso".to_string(),
                        full_path: iso_2.to_string(),
                        modified_epoch_secs: 1_775_900_000,
                        recommended_keep: false,
                    },
                ],
            });
        }
    }

    if 4_180_000_000 >= min_bytes {
        groups.push(DuplicateGroup {
            hash: "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4".to_string(),
            size_bytes: 4_180_000_000,
            wasted_bytes: 4_180_000_000,
            extension: "mp4".to_string(),
            category: FileCategory::Video,
            files: vec![
                DuplicateFileItem {
                    node_id: 1003,
                    name: "stream-highlight-09.mp4".to_string(),
                    full_path: vid_1.to_string(),
                    modified_epoch_secs: 1_775_910_000,
                    recommended_keep: true,
                },
                DuplicateFileItem {
                    node_id: 1004,
                    name: "stream-highlight-09-backup.mp4".to_string(),
                    full_path: vid_2.to_string(),
                    modified_epoch_secs: 1_775_820_000,
                    recommended_keep: false,
                },
            ],
        });
    }

    let total_wasted_bytes = groups.iter().map(|g| g.wasted_bytes).sum();
    let total_duplicate_files = groups.iter().map(|g| g.files.len().saturating_sub(1)).sum();
    DuplicateScanResult {
        elapsed_ms: 420,
        min_bytes,
        total_groups: groups.len(),
        total_duplicate_files,
        total_wasted_bytes,
        groups,
    }
}
