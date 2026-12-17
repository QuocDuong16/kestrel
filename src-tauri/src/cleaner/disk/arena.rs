use std::cmp::Ordering;
use std::collections::HashMap;
use std::fs::File;
#[cfg(any(target_os = "windows", test))]
use std::io::{BufReader, Read};
use std::io::{BufWriter, Write};
use std::path::Path;

use super::safety::is_disk_path_protected;
use super::types::{
    CategoryStat, DiskBreadcrumb, DiskChildrenPage, DiskNodeItem, DiskScanSummary, ExtensionStat,
    FileCategory, TreemapRect,
};

pub const NONE_NODE: u32 = u32::MAX;
const FLAG_IS_DIR: u8 = 1 << 0;
const FLAG_HARDLINK_DUP: u8 = 1 << 1;
const FLAG_DELETED: u8 = 1 << 2;

const BINARY_MAGIC: &[u8; 8] = b"KDSK\x01\x00\x00\x00";

/// Compact flat node (~56 bytes) stored contiguously inside `DiskArena`.
/// Avoids per-node heap allocations so 1,000,000 files fit in ~55 MB of RAM.
#[derive(Debug, Clone, Copy)]
pub struct ArenaNode {
    pub parent: u32,
    pub children_start: u32,
    pub children_len: u32,
    pub name_off: u32,
    pub name_len: u16,
    pub ext_id: u16,
    pub category: u8,
    pub flags: u8,
    pub allocated: u64,
    pub logical: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub modified: i64,
}

impl ArenaNode {
    #[inline]
    pub fn is_dir(&self) -> bool {
        (self.flags & FLAG_IS_DIR) != 0
    }

    #[inline]
    pub fn is_hardlink_dup(&self) -> bool {
        (self.flags & FLAG_HARDLINK_DUP) != 0
    }

    #[inline]
    pub fn is_deleted(&self) -> bool {
        (self.flags & FLAG_DELETED) != 0
    }
}

/// Complete in-memory disk space tree for one scanned drive or folder.
/// Held exclusively in Rust memory and dropped immediately when Dashboard closes.
#[derive(Debug, Clone)]
pub struct DiskArena {
    pub scan_id: String,
    pub root_path: String,
    pub engine: String,
    pub fallback_reason: Option<String>,
    pub elapsed_ms: u64,
    pub drive_total_bytes: Option<u64>,
    pub drive_used_bytes: Option<u64>,
    pub separator: char,
    pub root_id: u32,
    pub nodes: Vec<ArenaNode>,
    pub children_indices: Vec<u32>,
    pub name_pool: Vec<u8>,
    pub ext_table: Vec<String>,
    ext_lookup: HashMap<String, u16>,
    pub top_extensions: Vec<ExtensionStat>,
    pub category_breakdown: Vec<CategoryStat>,
}

impl DiskArena {
    pub fn new(
        scan_id: String,
        root_path: String,
        engine: String,
        fallback_reason: Option<String>,
        drive_total_bytes: Option<u64>,
        drive_used_bytes: Option<u64>,
        separator: char,
    ) -> Self {
        let mut arena = Self {
            scan_id,
            root_path: root_path.clone(),
            engine,
            fallback_reason,
            elapsed_ms: 0,
            drive_total_bytes,
            drive_used_bytes,
            separator,
            root_id: 0,
            nodes: Vec::with_capacity(4096),
            children_indices: Vec::new(),
            name_pool: Vec::with_capacity(64 * 1024),
            ext_table: vec![String::new()],
            ext_lookup: HashMap::new(),
            top_extensions: Vec::new(),
            category_breakdown: Vec::new(),
        };
        let root_id = arena.push_node(NONE_NODE, &root_path, true, 0, 0, 0, false);
        arena.root_id = root_id;
        arena
    }

    fn intern_extension(&mut self, name: &str, is_dir: bool) -> (u16, FileCategory) {
        if is_dir {
            return (0, FileCategory::Folder);
        }
        let Some(dot_idx) = name.rfind('.') else {
            return (0, FileCategory::Other);
        };
        if dot_idx == 0 || dot_idx + 1 >= name.len() {
            return (0, FileCategory::Other);
        }
        let ext_raw = &name[dot_idx + 1..];
        if ext_raw.len() > 20 || !ext_raw.is_ascii() {
            return (0, FileCategory::Other);
        }
        let ext_lower = ext_raw.to_ascii_lowercase();
        let category = FileCategory::from_extension(&ext_lower);
        if let Some(&id) = self.ext_lookup.get(&ext_lower) {
            return (id, category);
        }
        if self.ext_table.len() >= usize::from(u16::MAX) {
            return (0, category);
        }
        let id = u16::try_from(self.ext_table.len()).unwrap_or(0);
        self.ext_table.push(ext_lower.clone());
        self.ext_lookup.insert(ext_lower, id);
        (id, category)
    }

    /// Appends one file or folder node into the flat arena and returns its `node_id`.
    #[allow(clippy::too_many_arguments)]
    pub fn push_node(
        &mut self,
        parent: u32,
        name: &str,
        is_dir: bool,
        allocated: u64,
        logical: u64,
        modified: i64,
        is_hardlink_dup: bool,
    ) -> u32 {
        let name_bytes = name.as_bytes();
        let clamped_len = name_bytes.len().min(usize::from(u16::MAX));
        let name_off = u32::try_from(self.name_pool.len()).unwrap_or(u32::MAX);
        self.name_pool.extend_from_slice(&name_bytes[..clamped_len]);

        let (ext_id, category) = self.intern_extension(name, is_dir);
        let mut flags = 0u8;
        if is_dir {
            flags |= FLAG_IS_DIR;
        }
        if is_hardlink_dup {
            flags |= FLAG_HARDLINK_DUP;
        }

        let id = u32::try_from(self.nodes.len()).unwrap_or(u32::MAX - 1);
        self.nodes.push(ArenaNode {
            parent,
            children_start: 0,
            children_len: 0,
            name_off,
            name_len: u16::try_from(clamped_len).unwrap_or(u16::MAX),
            ext_id,
            category: category.to_u8(),
            flags,
            allocated,
            logical,
            file_count: if is_dir { 0 } else { 1 },
            folder_count: 0,
            modified,
        });
        id
    }

    /// Returns the borrowed UTF-8 name of `node_id`.
    #[inline]
    pub fn node_name(&self, node_id: u32) -> &str {
        let Some(node) = self.nodes.get(node_id as usize) else {
            return "";
        };
        let start = node.name_off as usize;
        let end = start.saturating_add(usize::from(node.name_len));
        self.name_pool
            .get(start..end)
            .and_then(|b| std::str::from_utf8(b).ok())
            .unwrap_or("")
    }

    /// Returns the lowercase extension string (without leading dot), or `""` if none.
    #[inline]
    pub fn node_ext(&self, node_id: u32) -> &str {
        let Some(node) = self.nodes.get(node_id as usize) else {
            return "";
        };
        self.ext_table
            .get(usize::from(node.ext_id))
            .map(String::as_str)
            .unwrap_or("")
    }

    /// Reconstructs the full filesystem path for `node_id` on demand.
    pub fn full_path(&self, node_id: u32) -> String {
        if node_id == self.root_id {
            return self.root_path.clone();
        }
        let mut parts: Vec<&str> = Vec::with_capacity(8);
        let mut cur = node_id;
        let mut guard = 0usize;
        while cur != NONE_NODE && cur != self.root_id && guard < 256 {
            parts.push(self.node_name(cur));
            cur = self
                .nodes
                .get(cur as usize)
                .map(|n| n.parent)
                .unwrap_or(NONE_NODE);
            guard += 1;
        }
        parts.reverse();

        let mut out = self.root_path.clone();
        for part in parts {
            if part.is_empty() {
                continue;
            }
            if !out.ends_with(self.separator) && !out.ends_with('/') && !out.ends_with('\\') {
                out.push(self.separator);
            }
            out.push_str(part);
        }
        out
    }

    /// Iterative bottom-up size rollup, flat child indexing, descending size sort,
    /// and extension/category breakdown computation. Safe for arbitrarily deep trees.
    pub fn finalize(&mut self) {
        let n = self.nodes.len();
        if n == 0 {
            return;
        }

        // 1. Reset folder aggregates and count direct children per node.
        let mut child_counts = vec![0u32; n];
        for (idx, node) in self.nodes.iter_mut().enumerate() {
            if node.is_dir() {
                node.allocated = 0;
                node.logical = 0;
                node.file_count = 0;
                node.folder_count = 0;
            } else {
                node.file_count = if node.is_deleted() { 0 } else { 1 };
                node.folder_count = 0;
            }
            node.children_start = 0;
            node.children_len = 0;

            let p = node.parent;
            if idx != self.root_id as usize && p != NONE_NODE && (p as usize) < n {
                child_counts[p as usize] = child_counts[p as usize].saturating_add(1);
            }
        }

        // 2. Prefix sums -> flat `children_indices` buffer.
        let mut total_links = 0usize;
        for (idx, &cnt) in child_counts.iter().enumerate() {
            self.nodes[idx].children_start = u32::try_from(total_links).unwrap_or(u32::MAX);
            self.nodes[idx].children_len = cnt;
            total_links = total_links.saturating_add(cnt as usize);
        }

        self.children_indices = vec![0u32; total_links];
        let mut write_cursors: Vec<usize> = self
            .nodes
            .iter()
            .map(|node| node.children_start as usize)
            .collect();

        for idx in 0..n {
            if idx == self.root_id as usize {
                continue;
            }
            let p = self.nodes[idx].parent;
            if p != NONE_NODE && (p as usize) < n {
                let pos = write_cursors[p as usize];
                if pos < self.children_indices.len() {
                    self.children_indices[pos] = u32::try_from(idx).unwrap_or(0);
                    write_cursors[p as usize] = pos + 1;
                }
            }
        }

        // 3. BFS from root to get topological order, then traverse in reverse for bottom-up rollup.
        let mut order = Vec::with_capacity(n);
        let mut visited = vec![false; n];
        if (self.root_id as usize) < n {
            visited[self.root_id as usize] = true;
            order.push(self.root_id);
        }
        let mut head = 0usize;
        while head < order.len() {
            let cur = order[head];
            head += 1;
            let start = self.nodes[cur as usize].children_start as usize;
            let len = self.nodes[cur as usize].children_len as usize;
            let end = start.saturating_add(len).min(self.children_indices.len());
            for &child in &self.children_indices[start..end] {
                if (child as usize) < n && !visited[child as usize] {
                    visited[child as usize] = true;
                    order.push(child);
                }
            }
        }

        for &idx in order.iter().rev() {
            let node = self.nodes[idx as usize];
            if idx == self.root_id || node.is_deleted() {
                continue;
            }
            let p = node.parent;
            if p == NONE_NODE || (p as usize) >= n {
                continue;
            }
            let parent = &mut self.nodes[p as usize];
            parent.allocated = parent.allocated.saturating_add(node.allocated);
            parent.logical = parent.logical.saturating_add(node.logical);
            parent.file_count = parent.file_count.saturating_add(node.file_count);
            parent.folder_count = parent
                .folder_count
                .saturating_add(node.folder_count)
                .saturating_add(if node.is_dir() { 1 } else { 0 });
            if node.modified > parent.modified {
                parent.modified = node.modified;
            }
        }

        // 4. Sort each directory's direct children by allocated DESC (tie-break logical DESC).
        for idx in 0..n {
            let start = self.nodes[idx].children_start as usize;
            let len = self.nodes[idx].children_len as usize;
            if len <= 1 {
                continue;
            }
            let end = start.saturating_add(len).min(self.children_indices.len());
            let nodes_ref = &self.nodes;
            self.children_indices[start..end].sort_unstable_by(|&a, &b| {
                let na = &nodes_ref[a as usize];
                let nb = &nodes_ref[b as usize];
                nb.allocated
                    .cmp(&na.allocated)
                    .then_with(|| nb.logical.cmp(&na.logical))
                    .then_with(|| a.cmp(&b))
            });
        }

        self.recompute_breakdowns();
    }

    fn recompute_breakdowns(&mut self) {
        let mut ext_alloc = vec![0u64; self.ext_table.len()];
        let mut ext_logical = vec![0u64; self.ext_table.len()];
        let mut ext_count = vec![0u64; self.ext_table.len()];
        let mut cat_alloc = [0u64; 11];
        let mut cat_count = [0u64; 11];

        let mut total_file_alloc = 0u64;

        for node in &self.nodes {
            if node.is_dir() || node.is_deleted() {
                continue;
            }
            total_file_alloc = total_file_alloc.saturating_add(node.allocated);
            let ext_idx = usize::from(node.ext_id);
            if ext_idx < ext_alloc.len() {
                ext_alloc[ext_idx] = ext_alloc[ext_idx].saturating_add(node.allocated);
                ext_logical[ext_idx] = ext_logical[ext_idx].saturating_add(node.logical);
                ext_count[ext_idx] = ext_count[ext_idx].saturating_add(1);
            }
            let cat_idx = usize::from(node.category).min(10);
            cat_alloc[cat_idx] = cat_alloc[cat_idx].saturating_add(node.allocated);
            cat_count[cat_idx] = cat_count[cat_idx].saturating_add(1);
        }

        let denom = total_file_alloc.max(1) as f64;

        let mut ext_stats: Vec<ExtensionStat> = self
            .ext_table
            .iter()
            .enumerate()
            .filter_map(|(idx, ext)| {
                let count = ext_count[idx];
                let alloc = ext_alloc[idx];
                if count == 0 || (alloc == 0 && ext_logical[idx] == 0) {
                    return None;
                }
                let label = if ext.is_empty() {
                    "(no ext)".to_string()
                } else {
                    format!(".{ext}")
                };
                Some(ExtensionStat {
                    extension: label,
                    category: if ext.is_empty() {
                        FileCategory::Other
                    } else {
                        FileCategory::from_extension(ext)
                    },
                    allocated_bytes: alloc,
                    logical_bytes: ext_logical[idx],
                    file_count: count,
                    percent: ((alloc as f64 / denom) * 100.0) as f32,
                })
            })
            .collect();

        ext_stats.sort_by(|a, b| {
            b.allocated_bytes
                .cmp(&a.allocated_bytes)
                .then_with(|| b.file_count.cmp(&a.file_count))
        });
        ext_stats.truncate(40);
        self.top_extensions = ext_stats;

        let mut cats: Vec<CategoryStat> = (1u8..=10u8)
            .filter_map(|cat_u8| {
                let idx = usize::from(cat_u8);
                if cat_count[idx] == 0 {
                    return None;
                }
                Some(CategoryStat {
                    category: FileCategory::from_u8(cat_u8),
                    allocated_bytes: cat_alloc[idx],
                    file_count: cat_count[idx],
                    percent: ((cat_alloc[idx] as f64 / denom) * 100.0) as f32,
                })
            })
            .collect();
        cats.sort_by_key(|a| std::cmp::Reverse(a.allocated_bytes));
        self.category_breakdown = cats;
    }

    pub fn summary(&self) -> DiskScanSummary {
        let root = self.nodes.get(self.root_id as usize);
        DiskScanSummary {
            scan_id: self.scan_id.clone(),
            root_path: self.root_path.clone(),
            engine: self.engine.clone(),
            fallback_reason: self.fallback_reason.clone(),
            elapsed_ms: self.elapsed_ms,
            total_allocated_bytes: root.map(|r| r.allocated).unwrap_or(0),
            total_logical_bytes: root.map(|r| r.logical).unwrap_or(0),
            total_files: root.map(|r| r.file_count).unwrap_or(0),
            total_folders: root.map(|r| r.folder_count).unwrap_or(0),
            drive_total_bytes: self.drive_total_bytes,
            drive_used_bytes: self.drive_used_bytes,
            root_node_id: self.root_id,
            top_extensions: self.top_extensions.clone(),
            category_breakdown: self.category_breakdown.clone(),
        }
    }

    pub fn to_node_item(&self, node_id: u32, parent_allocated: u64) -> Option<DiskNodeItem> {
        let node = self.nodes.get(node_id as usize)?;
        let full_path = self.full_path(node_id);
        let pct = if parent_allocated == 0 {
            if node_id == self.root_id { 100.0 } else { 0.0 }
        } else {
            ((node.allocated as f64 / parent_allocated as f64) * 100.0).clamp(0.0, 100.0) as f32
        };
        Some(DiskNodeItem {
            id: node_id,
            parent_id: (node.parent != NONE_NODE).then_some(node.parent),
            name: self.node_name(node_id).to_string(),
            full_path: full_path.clone(),
            is_dir: node.is_dir(),
            allocated_bytes: node.allocated,
            logical_bytes: node.logical,
            file_count: node.file_count,
            folder_count: node.folder_count,
            percent_of_parent: pct,
            extension: self.node_ext(node_id).to_string(),
            category: FileCategory::from_u8(node.category),
            modified_epoch_secs: node.modified,
            protected: is_disk_path_protected(&full_path),
            is_hardlink_dup: node.is_hardlink_dup(),
        })
    }

    pub fn breadcrumbs(&self, node_id: u32) -> Vec<DiskBreadcrumb> {
        let mut chain = Vec::with_capacity(8);
        let mut cur = node_id;
        let mut guard = 0usize;
        while cur != NONE_NODE && (cur as usize) < self.nodes.len() && guard < 256 {
            chain.push(DiskBreadcrumb {
                node_id: cur,
                name: self.node_name(cur).to_string(),
                full_path: self.full_path(cur),
            });
            if cur == self.root_id {
                break;
            }
            cur = self.nodes[cur as usize].parent;
            guard += 1;
        }
        chain.reverse();
        chain
    }

    /// Returns one lazy-loaded page of children for `node_id` sorted by `sort_by`.
    pub fn get_children_page(
        &self,
        node_id: u32,
        sort_by: &str,
        desc: bool,
        offset: usize,
        limit: usize,
    ) -> Result<DiskChildrenPage, String> {
        let parent_node = self
            .nodes
            .get(node_id as usize)
            .ok_or_else(|| format!("Unknown disk node id: {node_id}"))?;
        let parent_alloc = parent_node.allocated;
        let grandparent_alloc = if parent_node.parent != NONE_NODE {
            self.nodes
                .get(parent_node.parent as usize)
                .map(|n| n.allocated)
                .unwrap_or(parent_alloc)
        } else {
            parent_alloc
        };
        let parent = self
            .to_node_item(node_id, grandparent_alloc)
            .ok_or_else(|| "Failed to materialize parent node".to_string())?;

        let start = parent_node.children_start as usize;
        let len = parent_node.children_len as usize;
        let end = start.saturating_add(len).min(self.children_indices.len());
        let mut active_children: Vec<u32> = self.children_indices[start..end]
            .iter()
            .copied()
            .filter(|&cid| {
                self.nodes
                    .get(cid as usize)
                    .map(|n| !n.is_deleted())
                    .unwrap_or(false)
            })
            .collect();

        let sort_key = sort_by.trim().to_ascii_lowercase();
        let needs_custom_sort = !(sort_key.is_empty() || (sort_key == "size" && desc));
        if needs_custom_sort {
            active_children.sort_by(|&a, &b| {
                let na = &self.nodes[a as usize];
                let nb = &self.nodes[b as usize];
                let ord = match sort_key.as_str() {
                    "name" => self
                        .node_name(a)
                        .to_ascii_lowercase()
                        .cmp(&self.node_name(b).to_ascii_lowercase()),
                    "files" => na.file_count.cmp(&nb.file_count),
                    "modified" => na.modified.cmp(&nb.modified),
                    _ => na.allocated.cmp(&nb.allocated),
                };
                if desc { ord.reverse() } else { ord }
            });
        }

        let total_children = active_children.len();
        let clamped_limit = limit.clamp(1, 500);
        let items: Vec<DiskNodeItem> = active_children
            .into_iter()
            .skip(offset)
            .take(clamped_limit)
            .filter_map(|cid| self.to_node_item(cid, parent_alloc))
            .collect();

        Ok(DiskChildrenPage {
            parent,
            breadcrumbs: self.breadcrumbs(node_id),
            total_children,
            items,
        })
    }

    /// Computes normalized Squarified Treemap rectangles (`[0.0..1.0]`) for `folder_id`.
    /// Large folders subdivide one level down into their top children to give WizTree's
    /// recognizable clustered visual layout while staying capped at `max_rects` for 60 FPS canvas rendering.
    pub fn compute_squarified_treemap(&self, folder_id: u32, max_rects: usize) -> Vec<TreemapRect> {
        let Some(root_node) = self.nodes.get(folder_id as usize) else {
            return Vec::new();
        };
        let total_view_bytes = root_node.allocated;
        if total_view_bytes == 0 {
            return Vec::new();
        }

        let cap = max_rects.clamp(16, 400);
        let direct = self.active_sized_children(folder_id, cap);
        if direct.is_empty() {
            return Vec::new();
        }

        let top_rects = squarify_layout(&direct, 0.0, 0.0, 1.0, 1.0);
        let mut out = Vec::with_capacity(cap);

        for (cid, rect) in top_rects {
            if out.len() >= cap {
                break;
            }
            let node = &self.nodes[cid as usize];
            let area = rect.w * rect.h;
            let remaining = cap.saturating_sub(out.len());

            // Subdivide large folders (> 4% of viewport area) into their top children
            // so users see WizTree-style clustered file/folder blocks inside big folders.
            if node.is_dir() && area >= 0.04 && remaining >= 6 {
                let sub_budget = ((area * cap as f32) as usize).clamp(4, remaining.min(36));
                let sub_children = self.active_sized_children(cid, sub_budget);
                if sub_children.len() >= 2 {
                    let pad_x = (rect.w * 0.012).min(0.004);
                    let pad_y = (rect.h * 0.012).min(0.004);
                    let inner_x = rect.x + pad_x;
                    let inner_y = rect.y + pad_y;
                    let inner_w = (rect.w - pad_x * 2.0).max(0.001);
                    let inner_h = (rect.h - pad_y * 2.0).max(0.001);
                    let sub_rects =
                        squarify_layout(&sub_children, inner_x, inner_y, inner_w, inner_h);
                    for (scid, srect) in sub_rects {
                        if out.len() >= cap {
                            break;
                        }
                        if let Some(tr) = self.make_treemap_rect(scid, srect, total_view_bytes) {
                            out.push(tr);
                        }
                    }
                    continue;
                }
            }

            if let Some(tr) = self.make_treemap_rect(cid, rect, total_view_bytes) {
                out.push(tr);
            }
        }

        out
    }

    fn active_sized_children(&self, folder_id: u32, max_items: usize) -> Vec<(u32, u64)> {
        let Some(folder) = self.nodes.get(folder_id as usize) else {
            return Vec::new();
        };
        let start = folder.children_start as usize;
        let len = folder.children_len as usize;
        let end = start.saturating_add(len).min(self.children_indices.len());
        self.children_indices[start..end]
            .iter()
            .copied()
            .filter_map(|cid| {
                let n = self.nodes.get(cid as usize)?;
                if n.is_deleted() || n.allocated == 0 {
                    return None;
                }
                Some((cid, n.allocated))
            })
            .take(max_items)
            .collect()
    }

    fn make_treemap_rect(
        &self,
        node_id: u32,
        r: RectF,
        total_view_bytes: u64,
    ) -> Option<TreemapRect> {
        if !r.x.is_finite()
            || !r.y.is_finite()
            || !r.w.is_finite()
            || !r.h.is_finite()
            || r.w <= 0.0005
            || r.h <= 0.0005
        {
            return None;
        }
        let node = self.nodes.get(node_id as usize)?;
        let full_path = self.full_path(node_id);
        let category = if node.is_dir() {
            self.dominant_folder_category(node_id)
        } else {
            FileCategory::from_u8(node.category)
        };
        Some(TreemapRect {
            node_id,
            name: self.node_name(node_id).to_string(),
            full_path: full_path.clone(),
            is_dir: node.is_dir(),
            allocated_bytes: node.allocated,
            percent_of_view: ((node.allocated as f64 / total_view_bytes.max(1) as f64) * 100.0)
                .clamp(0.0, 100.0) as f32,
            category,
            extension: self.node_ext(node_id).to_string(),
            protected: is_disk_path_protected(&full_path),
            x: r.x.clamp(0.0, 1.0),
            y: r.y.clamp(0.0, 1.0),
            w: r.w.clamp(0.0, 1.0 - r.x.clamp(0.0, 1.0)),
            h: r.h.clamp(0.0, 1.0 - r.y.clamp(0.0, 1.0)),
        })
    }

    fn dominant_folder_category(&self, folder_id: u32) -> FileCategory {
        let Some(folder) = self.nodes.get(folder_id as usize) else {
            return FileCategory::Folder;
        };
        let start = folder.children_start as usize;
        let len = folder.children_len as usize;
        let end = start.saturating_add(len).min(self.children_indices.len());
        for &cid in self.children_indices[start..end].iter().take(5) {
            if let Some(child) = self.nodes.get(cid as usize)
                && !child.is_deleted()
                && !child.is_dir()
                && child.allocated > 0
            {
                return FileCategory::from_u8(child.category);
            }
        }
        FileCategory::Folder
    }

    /// Instant file search across the entire scanned drive/folder (WizTree "File View").
    /// Supports glob wildcards (`*.mp4`, `*cache*`), size floor, category, extension,
    /// and modified-age cutoff (`older_than_days`).
    #[allow(clippy::too_many_arguments)]
    pub fn search_files(
        &self,
        query: &str,
        min_bytes: u64,
        category_filter: Option<FileCategory>,
        extension_filter: Option<&str>,
        max_modified_before_secs: Option<i64>,
        limit: usize,
    ) -> Vec<DiskNodeItem> {
        let trimmed_query = query.trim().to_ascii_lowercase();
        let has_wildcard = trimmed_query.contains('*') || trimmed_query.contains('?');
        let normalized_ext = extension_filter
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty());
        let cap = limit.clamp(1, 500);

        let root_alloc = self
            .nodes
            .get(self.root_id as usize)
            .map(|n| n.allocated)
            .unwrap_or(1)
            .max(1);

        let mut matches: Vec<(u32, u64)> = Vec::with_capacity(cap * 2);

        for (idx, node) in self.nodes.iter().enumerate() {
            if node.is_dir() || node.is_deleted() {
                continue;
            }
            if node.allocated < min_bytes && node.logical < min_bytes {
                continue;
            }
            if let Some(cutoff) = max_modified_before_secs
                && (node.modified <= 0 || node.modified > cutoff)
            {
                continue;
            }
            if let Some(cat) = category_filter
                && FileCategory::from_u8(node.category) != cat
            {
                continue;
            }
            let node_id = u32::try_from(idx).unwrap_or(0);
            if let Some(ref ext_req) = normalized_ext {
                let ext = self.node_ext(node_id);
                if ext_req == "(no ext)" {
                    if !ext.is_empty() {
                        continue;
                    }
                } else if ext != ext_req.as_str() {
                    continue;
                }
            }

            if !trimmed_query.is_empty() {
                let name_lower = self.node_name(node_id).to_ascii_lowercase();
                let name_hit = if has_wildcard {
                    wildcard_match(&trimmed_query, &name_lower)
                } else {
                    name_lower.contains(&trimmed_query)
                };
                if !name_hit {
                    // Only reconstruct full path if name didn't match and query looks like path/folder term.
                    let full_lower = self.full_path(node_id).to_ascii_lowercase();
                    let path_hit = if has_wildcard {
                        wildcard_match(&trimmed_query, &full_lower)
                    } else {
                        full_lower.contains(&trimmed_query)
                    };
                    if !path_hit {
                        continue;
                    }
                }
            }

            matches.push((node_id, node.allocated.max(node.logical)));
        }

        matches.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        matches.truncate(cap);

        matches
            .into_iter()
            .filter_map(|(nid, _)| self.to_node_item(nid, root_alloc))
            .collect()
    }

    /// Exports a UTF-8 with BOM CSV report (Excel-friendly for Vietnamese paths) of either the
    /// children of `folder_id` (up to 10,000 rows) or the top largest files across the scan.
    pub fn export_csv(&self, folder_id: Option<u32>, max_rows: usize) -> String {
        let mut out = String::with_capacity(64 * 1024);
        // UTF-8 BOM so Microsoft Excel auto-detects UTF-8 Vietnamese filenames cleanly.
        out.push('\u{FEFF}');
        out.push_str(
            "Name,Full Path,Type,Allocated Bytes,Logical Bytes,Files,Folders,Modified Unix\r\n",
        );

        let cap = max_rows.clamp(10, 10_000);
        let rows: Vec<DiskNodeItem> = if let Some(fid) = folder_id {
            self.get_children_page(fid, "size", true, 0, cap)
                .map(|p| p.items)
                .unwrap_or_default()
        } else {
            self.search_files("", 0, None, None, None, cap)
        };

        for item in rows {
            out.push_str(&csv_escape(&item.name));
            out.push(',');
            out.push_str(&csv_escape(&item.full_path));
            out.push(',');
            out.push_str(if item.is_dir { "Folder" } else { "File" });
            out.push(',');
            out.push_str(&item.allocated_bytes.to_string());
            out.push(',');
            out.push_str(&item.logical_bytes.to_string());
            out.push(',');
            out.push_str(&item.file_count.to_string());
            out.push(',');
            out.push_str(&item.folder_count.to_string());
            out.push(',');
            out.push_str(&item.modified_epoch_secs.to_string());
            out.push_str("\r\n");
        }
        out
    }

    /// Marks any arena nodes matching `trashed_paths` as deleted and rolls back their size
    /// across ancestor folders immediately — no full rescan required!
    pub fn mark_paths_deleted(&mut self, trashed_paths: &[String]) -> u64 {
        if trashed_paths.is_empty() {
            return 0;
        }
        let target_set: std::collections::HashSet<String> = trashed_paths
            .iter()
            .map(|p| normalize_path_key(p))
            .collect();

        let mut matched_ids = Vec::new();
        for idx in 0..self.nodes.len() {
            let nid = u32::try_from(idx).unwrap_or(0);
            if nid == self.root_id || self.nodes[idx].is_deleted() {
                continue;
            }
            let key = normalize_path_key(&self.full_path(nid));
            if target_set.contains(&key) {
                matched_ids.push(nid);
            }
        }

        let mut freed_total = 0u64;
        for nid in matched_ids {
            if self.nodes[nid as usize].is_deleted() {
                continue;
            }
            let node = self.nodes[nid as usize];
            let delta_alloc = node.allocated;
            let delta_logical = node.logical;
            let delta_files = node.file_count;
            let delta_folders = node
                .folder_count
                .saturating_add(if node.is_dir() { 1 } else { 0 });

            freed_total = freed_total.saturating_add(delta_alloc.max(delta_logical));
            self.mark_subtree_deleted(nid);

            // Subtract from ancestors up to root.
            let mut cur = node.parent;
            let mut guard = 0usize;
            while cur != NONE_NODE && (cur as usize) < self.nodes.len() && guard < 256 {
                let anc = &mut self.nodes[cur as usize];
                anc.allocated = anc.allocated.saturating_sub(delta_alloc);
                anc.logical = anc.logical.saturating_sub(delta_logical);
                anc.file_count = anc.file_count.saturating_sub(delta_files);
                anc.folder_count = anc.folder_count.saturating_sub(delta_folders);
                if cur == self.root_id {
                    break;
                }
                cur = anc.parent;
                guard += 1;
            }
        }

        // Re-sort direct children of non-deleted folders and recompute extension/category stats.
        let n = self.nodes.len();
        for idx in 0..n {
            let start = self.nodes[idx].children_start as usize;
            let len = self.nodes[idx].children_len as usize;
            if len <= 1 {
                continue;
            }
            let end = start.saturating_add(len).min(self.children_indices.len());
            let nodes_ref = &self.nodes;
            self.children_indices[start..end].sort_unstable_by(|&a, &b| {
                let na = &nodes_ref[a as usize];
                let nb = &nodes_ref[b as usize];
                nb.allocated
                    .cmp(&na.allocated)
                    .then_with(|| nb.logical.cmp(&na.logical))
                    .then_with(|| a.cmp(&b))
            });
        }
        self.recompute_breakdowns();
        freed_total
    }

    fn mark_subtree_deleted(&mut self, root_id: u32) {
        let mut stack = vec![root_id];
        while let Some(cur) = stack.pop() {
            if let Some(node) = self.nodes.get_mut(cur as usize) {
                if node.is_deleted() {
                    continue;
                }
                node.flags |= FLAG_DELETED;
                let start = node.children_start as usize;
                let len = node.children_len as usize;
                let end = start.saturating_add(len).min(self.children_indices.len());
                for &child in &self.children_indices[start..end] {
                    stack.push(child);
                }
            }
        }
    }

    /// Writes the finalized `DiskArena` to a compact binary snapshot (`KDSK` v1)
    /// so the elevated `$MFT` worker transfers 1M files back to Kestrel in < 100 ms.
    pub fn write_binary(&self, path: &Path) -> Result<(), String> {
        let file =
            File::create(path).map_err(|e| format!("Failed to create disk snapshot: {e}"))?;
        let mut w = BufWriter::with_capacity(1024 * 1024, file);

        w.write_all(BINARY_MAGIC)
            .map_err(|e| format!("Write error: {e}"))?;
        write_str(&mut w, &self.scan_id)?;
        write_str(&mut w, &self.root_path)?;
        write_str(&mut w, &self.engine)?;
        write_opt_str(&mut w, self.fallback_reason.as_deref())?;
        write_u64(&mut w, self.elapsed_ms)?;
        write_opt_u64(&mut w, self.drive_total_bytes)?;
        write_opt_u64(&mut w, self.drive_used_bytes)?;
        write_u32(&mut w, self.separator as u32)?;
        write_u32(&mut w, self.root_id)?;

        // Extensions table
        write_u32(&mut w, u32::try_from(self.ext_table.len()).unwrap_or(0))?;
        for ext in &self.ext_table {
            write_str(&mut w, ext)?;
        }

        // Name pool
        write_u32(&mut w, u32::try_from(self.name_pool.len()).unwrap_or(0))?;
        w.write_all(&self.name_pool)
            .map_err(|e| format!("Write name pool failed: {e}"))?;

        // Nodes
        write_u32(&mut w, u32::try_from(self.nodes.len()).unwrap_or(0))?;
        for node in &self.nodes {
            write_u32(&mut w, node.parent)?;
            write_u32(&mut w, node.children_start)?;
            write_u32(&mut w, node.children_len)?;
            write_u32(&mut w, node.name_off)?;
            write_u16(&mut w, node.name_len)?;
            write_u16(&mut w, node.ext_id)?;
            w.write_all(&[node.category, node.flags])
                .map_err(|e| format!("Write node flags failed: {e}"))?;
            write_u64(&mut w, node.allocated)?;
            write_u64(&mut w, node.logical)?;
            write_u64(&mut w, node.file_count)?;
            write_u64(&mut w, node.folder_count)?;
            write_i64(&mut w, node.modified)?;
        }

        // Children indices
        write_u32(
            &mut w,
            u32::try_from(self.children_indices.len()).unwrap_or(0),
        )?;
        for &cid in &self.children_indices {
            write_u32(&mut w, cid)?;
        }

        w.flush()
            .map_err(|e| format!("Flush disk snapshot failed: {e}"))?;
        Ok(())
    }

    /// Loads a compact binary `KDSK` v1 snapshot written by the elevated `$MFT` worker.
    #[cfg(any(target_os = "windows", test))]
    pub fn read_binary(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open disk snapshot: {e}"))?;
        let mut r = BufReader::with_capacity(1024 * 1024, file);

        let mut magic = [0u8; 8];
        r.read_exact(&mut magic)
            .map_err(|e| format!("Failed to read snapshot header: {e}"))?;
        if &magic != BINARY_MAGIC {
            return Err("Invalid disk snapshot header magic".to_string());
        }

        let scan_id = read_str(&mut r)?;
        let root_path = read_str(&mut r)?;
        let engine = read_str(&mut r)?;
        let fallback_reason = read_opt_str(&mut r)?;
        let elapsed_ms = read_u64(&mut r)?;
        let drive_total_bytes = read_opt_u64(&mut r)?;
        let drive_used_bytes = read_opt_u64(&mut r)?;
        let sep_u32 = read_u32(&mut r)?;
        let separator = char::from_u32(sep_u32).unwrap_or('\\');
        let root_id = read_u32(&mut r)?;

        let ext_len = read_u32(&mut r)? as usize;
        if ext_len > 70_000 {
            return Err("Corrupt snapshot extension table".to_string());
        }
        let mut ext_table = Vec::with_capacity(ext_len);
        let mut ext_lookup = HashMap::with_capacity(ext_len);
        for idx in 0..ext_len {
            let ext = read_str(&mut r)?;
            if idx > 0
                && let Ok(id) = u16::try_from(idx)
            {
                ext_lookup.insert(ext.clone(), id);
            }
            ext_table.push(ext);
        }

        let pool_len = read_u32(&mut r)? as usize;
        if pool_len > 512 * 1024 * 1024 {
            return Err("Snapshot name pool exceeds safety limit".to_string());
        }
        let mut name_pool = vec![0u8; pool_len];
        r.read_exact(&mut name_pool)
            .map_err(|e| format!("Failed to read snapshot name pool: {e}"))?;

        let node_len = read_u32(&mut r)? as usize;
        if node_len > 15_000_000 {
            return Err("Snapshot node count exceeds safety limit".to_string());
        }
        let mut nodes = Vec::with_capacity(node_len);
        for _ in 0..node_len {
            let parent = read_u32(&mut r)?;
            let children_start = read_u32(&mut r)?;
            let children_len = read_u32(&mut r)?;
            let name_off = read_u32(&mut r)?;
            let name_len = read_u16(&mut r)?;
            let ext_id = read_u16(&mut r)?;
            let mut pair = [0u8; 2];
            r.read_exact(&mut pair)
                .map_err(|e| format!("Failed to read node flags: {e}"))?;
            let allocated = read_u64(&mut r)?;
            let logical = read_u64(&mut r)?;
            let file_count = read_u64(&mut r)?;
            let folder_count = read_u64(&mut r)?;
            let modified = read_i64(&mut r)?;
            nodes.push(ArenaNode {
                parent,
                children_start,
                children_len,
                name_off,
                name_len,
                ext_id,
                category: pair[0],
                flags: pair[1],
                allocated,
                logical,
                file_count,
                folder_count,
                modified,
            });
        }

        let ch_len = read_u32(&mut r)? as usize;
        if ch_len > 15_000_000 {
            return Err("Snapshot children count exceeds safety limit".to_string());
        }
        let mut children_indices = Vec::with_capacity(ch_len);
        for _ in 0..ch_len {
            children_indices.push(read_u32(&mut r)?);
        }

        let mut arena = Self {
            scan_id,
            root_path,
            engine,
            fallback_reason,
            elapsed_ms,
            drive_total_bytes,
            drive_used_bytes,
            separator,
            root_id,
            nodes,
            children_indices,
            name_pool,
            ext_table,
            ext_lookup,
            top_extensions: Vec::new(),
            category_breakdown: Vec::new(),
        };
        arena.recompute_breakdowns();
        Ok(arena)
    }
}

#[derive(Debug, Clone, Copy)]
struct RectF {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

/// Bruls-Huizing-van Wijk Squarified Treemap layout producing near-square rectangles
/// inside `(x, y, w, h)` for items sorted descending by weight.
fn squarify_layout(items: &[(u32, u64)], x: f32, y: f32, w: f32, h: f32) -> Vec<(u32, RectF)> {
    let total_weight: f64 = items.iter().map(|&(_, v)| v as f64).sum();
    if total_weight <= 0.0 || w <= 0.0 || h <= 0.0 {
        return Vec::new();
    }

    let total_area = f64::from(w) * f64::from(h);
    let mut scaled: Vec<(u32, f64)> = items
        .iter()
        .filter(|&&(_, v)| v > 0)
        .map(|&(id, v)| (id, (v as f64 / total_weight) * total_area))
        .collect();
    scaled.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));

    let mut out = Vec::with_capacity(scaled.len());
    let mut rx = f64::from(x);
    let mut ry = f64::from(y);
    let mut rw = f64::from(w);
    let mut rh = f64::from(h);

    let mut idx = 0usize;
    while idx < scaled.len() && rw > 1e-6 && rh > 1e-6 {
        let short_side = rw.min(rh);
        let mut row_end = idx + 1;
        let mut row_sum = scaled[idx].1;
        let mut best_worst = worst_aspect(scaled[idx].1, scaled[idx].1, row_sum, short_side);

        while row_end < scaled.len() {
            let candidate_sum = row_sum + scaled[row_end].1;
            let candidate_worst =
                worst_aspect(scaled[idx].1, scaled[row_end].1, candidate_sum, short_side);
            if candidate_worst <= best_worst {
                row_sum = candidate_sum;
                best_worst = candidate_worst;
                row_end += 1;
            } else {
                break;
            }
        }

        // Lay out row [idx..row_end] along the shorter side.
        if rw >= rh {
            let strip_w = (row_sum / rh).min(rw);
            let mut cy = ry;
            for &(id, area) in &scaled[idx..row_end] {
                let cell_h = if strip_w > 1e-9 { area / strip_w } else { 0.0 };
                out.push((
                    id,
                    RectF {
                        x: rx as f32,
                        y: cy as f32,
                        w: strip_w as f32,
                        h: cell_h.min((ry + rh) - cy).max(0.0) as f32,
                    },
                ));
                cy += cell_h;
            }
            rx += strip_w;
            rw = (rw - strip_w).max(0.0);
        } else {
            let strip_h = (row_sum / rw).min(rh);
            let mut cx = rx;
            for &(id, area) in &scaled[idx..row_end] {
                let cell_w = if strip_h > 1e-9 { area / strip_h } else { 0.0 };
                out.push((
                    id,
                    RectF {
                        x: cx as f32,
                        y: ry as f32,
                        w: cell_w.min((rx + rw) - cx).max(0.0) as f32,
                        h: strip_h as f32,
                    },
                ));
                cx += cell_w;
            }
            ry += strip_h;
            rh = (rh - strip_h).max(0.0);
        }

        idx = row_end;
    }

    out
}

fn worst_aspect(max_area: f64, min_area: f64, sum_area: f64, side: f64) -> f64 {
    if min_area <= 0.0 || sum_area <= 0.0 || side <= 0.0 {
        return f64::INFINITY;
    }
    let s2 = sum_area * sum_area;
    let w2 = side * side;
    ((w2 * max_area) / s2).max(s2 / (w2 * min_area))
}

fn csv_escape(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

fn normalize_path_key(raw: &str) -> String {
    raw.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

/// Simple glob wildcard matcher supporting `*` and `?` (case-insensitive inputs).
pub fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(s) = star_idx {
            pi = s + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn write_u16<W: Write>(w: &mut W, v: u16) -> Result<(), String> {
    w.write_all(&v.to_le_bytes())
        .map_err(|e| format!("Write u16 failed: {e}"))
}
fn write_u32<W: Write>(w: &mut W, v: u32) -> Result<(), String> {
    w.write_all(&v.to_le_bytes())
        .map_err(|e| format!("Write u32 failed: {e}"))
}
fn write_u64<W: Write>(w: &mut W, v: u64) -> Result<(), String> {
    w.write_all(&v.to_le_bytes())
        .map_err(|e| format!("Write u64 failed: {e}"))
}
fn write_i64<W: Write>(w: &mut W, v: i64) -> Result<(), String> {
    w.write_all(&v.to_le_bytes())
        .map_err(|e| format!("Write i64 failed: {e}"))
}
fn write_str<W: Write>(w: &mut W, s: &str) -> Result<(), String> {
    let bytes = s.as_bytes();
    write_u32(w, u32::try_from(bytes.len()).unwrap_or(0))?;
    w.write_all(bytes)
        .map_err(|e| format!("Write str failed: {e}"))
}
fn write_opt_str<W: Write>(w: &mut W, s: Option<&str>) -> Result<(), String> {
    match s {
        Some(val) => {
            w.write_all(&[1u8]).map_err(|e| format!("Write opt: {e}"))?;
            write_str(w, val)
        }
        None => w.write_all(&[0u8]).map_err(|e| format!("Write opt: {e}")),
    }
}
fn write_opt_u64<W: Write>(w: &mut W, v: Option<u64>) -> Result<(), String> {
    match v {
        Some(val) => {
            w.write_all(&[1u8]).map_err(|e| format!("Write opt: {e}"))?;
            write_u64(w, val)
        }
        None => w.write_all(&[0u8]).map_err(|e| format!("Write opt: {e}")),
    }
}

#[cfg(any(target_os = "windows", test))]
fn read_u16<R: Read>(r: &mut R) -> Result<u16, String> {
    let mut b = [0u8; 2];
    r.read_exact(&mut b)
        .map_err(|e| format!("Read u16 failed: {e}"))?;
    Ok(u16::from_le_bytes(b))
}
#[cfg(any(target_os = "windows", test))]
fn read_u32<R: Read>(r: &mut R) -> Result<u32, String> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)
        .map_err(|e| format!("Read u32 failed: {e}"))?;
    Ok(u32::from_le_bytes(b))
}
#[cfg(any(target_os = "windows", test))]
fn read_u64<R: Read>(r: &mut R) -> Result<u64, String> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b)
        .map_err(|e| format!("Read u64 failed: {e}"))?;
    Ok(u64::from_le_bytes(b))
}
#[cfg(any(target_os = "windows", test))]
fn read_i64<R: Read>(r: &mut R) -> Result<i64, String> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b)
        .map_err(|e| format!("Read i64 failed: {e}"))?;
    Ok(i64::from_le_bytes(b))
}
#[cfg(any(target_os = "windows", test))]
fn read_str<R: Read>(r: &mut R) -> Result<String, String> {
    let len = read_u32(r)? as usize;
    if len > 1024 * 1024 {
        return Err("Corrupt string length in snapshot".to_string());
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)
        .map_err(|e| format!("Read str failed: {e}"))?;
    String::from_utf8(buf).map_err(|e| format!("Invalid UTF-8 in snapshot: {e}"))
}
#[cfg(any(target_os = "windows", test))]
fn read_opt_str<R: Read>(r: &mut R) -> Result<Option<String>, String> {
    let mut flag = [0u8; 1];
    r.read_exact(&mut flag)
        .map_err(|e| format!("Read opt str: {e}"))?;
    if flag[0] == 1 {
        Ok(Some(read_str(r)?))
    } else {
        Ok(None)
    }
}
#[cfg(any(target_os = "windows", test))]
fn read_opt_u64<R: Read>(r: &mut R) -> Result<Option<u64>, String> {
    let mut flag = [0u8; 1];
    r.read_exact(&mut flag)
        .map_err(|e| format!("Read opt u64: {e}"))?;
    if flag[0] == 1 {
        Ok(Some(read_u64(r)?))
    } else {
        Ok(None)
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{DiskArena, FileCategory, wildcard_match};

    fn sample_arena() -> DiskArena {
        let mut arena = DiskArena::new(
            "scan-1".to_string(),
            "C:\\".to_string(),
            "ntfs_mft".to_string(),
            None,
            Some(500_000_000_000),
            Some(200_000_000_000),
            '\\',
        );
        let root = arena.root_id;
        let users = arena.push_node(root, "Users", true, 0, 0, 100, false);
        let dev = arena.push_node(users, "Dev", true, 0, 0, 100, false);
        let videos = arena.push_node(dev, "Videos", true, 0, 0, 100, false);
        arena.push_node(
            videos,
            "demo.mp4",
            false,
            4_000_000_000,
            4_000_000_000,
            200,
            false,
        );
        arena.push_node(
            videos,
            "clip.mkv",
            false,
            1_000_000_000,
            1_000_000_000,
            210,
            false,
        );
        let downloads = arena.push_node(dev, "Downloads", true, 0, 0, 100, false);
        arena.push_node(
            downloads,
            "ubuntu.iso",
            false,
            6_000_000_000,
            6_000_000_000,
            300,
            false,
        );
        let windows = arena.push_node(root, "Windows", true, 0, 0, 100, false);
        arena.push_node(
            windows,
            "explorer.exe",
            false,
            5_000_000,
            5_000_000,
            150,
            false,
        );
        arena.finalize();
        arena
    }

    #[test]
    fn rolls_up_sizes_sorts_children_and_computes_treemap() {
        let arena = sample_arena();
        let summary = arena.summary();
        assert_eq!(summary.total_allocated_bytes, 11_005_000_000);
        assert_eq!(summary.total_files, 4);
        assert_eq!(summary.total_folders, 5);
        assert_eq!(summary.top_extensions[0].extension, ".iso");
        assert_eq!(summary.top_extensions[1].extension, ".mp4");

        let page = arena
            .get_children_page(arena.root_id, "size", true, 0, 50)
            .expect("children page");
        assert_eq!(page.items[0].name, "Users");
        assert_eq!(page.items[1].name, "Windows");
        assert!(page.items[1].protected);

        let rects = arena.compute_squarified_treemap(arena.root_id, 100);
        assert!(!rects.is_empty());
        let total_area: f32 = rects.iter().map(|r| r.w * r.h).sum();
        assert!(total_area > 0.85 && total_area <= 1.05);
        for r in &rects {
            assert!(r.x >= 0.0 && r.y >= 0.0 && r.w > 0.0 && r.h > 0.0);
            assert!(r.x + r.w <= 1.001 && r.y + r.h <= 1.001);
        }
    }

    #[test]
    fn searches_with_wildcards_updates_on_delete_and_roundtrips_binary() {
        let mut arena = sample_arena();
        assert!(wildcard_match("*.mp4", "demo.mp4"));
        assert!(!wildcard_match("*.mp4", "demo.mkv"));

        let vids = arena.search_files("*.mp4", 0, Some(FileCategory::Video), None, None, 20);
        assert_eq!(vids.len(), 1);
        assert_eq!(vids[0].name, "demo.mp4");

        let csv = arena.export_csv(Some(arena.root_id), 100);
        assert!(csv.starts_with('\u{FEFF}'));
        assert!(csv.contains("Users"));

        // Binary snapshot round-trip
        let tmp = std::env::temp_dir().join(format!("kestrel-kdsk-{}.bin", Uuid::new_v4()));
        arena.write_binary(&tmp).expect("write binary");
        let loaded = DiskArena::read_binary(&tmp).expect("read binary");
        let _ = fs::remove_file(&tmp);

        assert_eq!(loaded.summary().total_allocated_bytes, 11_005_000_000);
        assert_eq!(loaded.summary().total_files, 4);

        // Live deletion updates parent sizes without full rescan
        let freed = arena.mark_paths_deleted(&["C:\\Users\\Dev\\Downloads\\ubuntu.iso".into()]);
        assert_eq!(freed, 6_000_000_000);
        assert_eq!(arena.summary().total_allocated_bytes, 5_005_000_000);
        assert_eq!(arena.summary().total_files, 3);
    }
}
