use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;
use std::time::Instant;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const HASH_CHUNK_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadChecksum {
    pub sha256: String,
    pub md5: String,
    pub file_size_bytes: u64,
    pub duration_ms: u64,
}

/// Streams a downloaded file in 1 MiB chunks, computing both SHA-256 and MD5 in a single
/// sequential pass with constant ~1 MiB memory overhead (safe for multi-gigabyte ISOs).
pub fn compute_file_checksums(path: &Path) -> Result<DownloadChecksum, String> {
    if !path.is_file() {
        return Err(format!("Downloaded file not found: {}", path.display()));
    }
    let started = Instant::now();
    let file = File::open(path)
        .map_err(|err| format!("Failed to open {} for hashing: {err}", path.display()))?;
    let mut reader = BufReader::with_capacity(HASH_CHUNK_BYTES, file);
    let mut buf = vec![0u8; HASH_CHUNK_BYTES];

    let mut sha256 = Sha256::new();
    let mut md5 = Md5Hasher::new();
    let mut total_bytes = 0u64;

    loop {
        let read = reader
            .read(&mut buf)
            .map_err(|err| format!("Failed reading file for checksum: {err}"))?;
        if read == 0 {
            break;
        }
        let slice = &buf[..read];
        sha256.update(slice);
        md5.update(slice);
        total_bytes = total_bytes.saturating_add(read as u64);
    }

    let sha256_hex = hex::encode(sha256.finalize());
    let md5_hex = hex::encode(md5.finalize());
    let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

    Ok(DownloadChecksum {
        sha256: sha256_hex,
        md5: md5_hex,
        file_size_bytes: total_bytes,
        duration_ms,
    })
}

/// Minimal, zero-dependency RFC 1321 streaming MD5 implementation (used strictly for verifying
/// user-provided download file integrity checksums alongside SHA-256).
struct Md5Hasher {
    state: [u32; 4],
    total_len: u64,
    buf: [u8; 64],
    buf_len: usize,
}

impl Md5Hasher {
    const fn new() -> Self {
        Self {
            state: [0x6745_2301, 0xefcd_ab89, 0x98ba_dcfe, 0x1032_5476],
            total_len: 0,
            buf: [0u8; 64],
            buf_len: 0,
        }
    }

    fn update(&mut self, mut input: &[u8]) {
        self.total_len = self.total_len.wrapping_add(input.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(input.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&input[..take]);
            self.buf_len += take;
            input = &input[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                self.compress(&block);
                self.buf_len = 0;
            }
        }
        while input.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&input[..64]);
            self.compress(&block);
            input = &input[64..];
        }
        if !input.is_empty() {
            self.buf[..input.len()].copy_from_slice(input);
            self.buf_len = input.len();
        }
    }

    fn finalize(mut self) -> [u8; 16] {
        let bit_len = self.total_len.wrapping_mul(8);
        self.update(&[0x80]);
        let pad_zeros = if self.buf_len <= 56 {
            56 - self.buf_len
        } else {
            120 - self.buf_len
        };
        let zeros = [0u8; 64];
        let mut rem = pad_zeros;
        while rem > 0 {
            let step = rem.min(64);
            self.update(&zeros[..step]);
            rem -= step;
        }
        self.update(&bit_len.to_le_bytes());

        let mut out = [0u8; 16];
        for (idx, word) in self.state.iter().enumerate() {
            out[idx * 4..idx * 4 + 4].copy_from_slice(&word.to_le_bytes());
        }
        out
    }

    fn compress(&mut self, block: &[u8; 64]) {
        const S: [u32; 64] = [
            7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20,
            5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
            6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
        ];
        const K: [u32; 64] = [
            0xd76a_a478,
            0xe8c7_b756,
            0x2420_70db,
            0xc1bd_ceee,
            0xf57c_0faf,
            0x4787_c62a,
            0xa830_4613,
            0xfd46_9501,
            0x6980_98d8,
            0x8b44_f7af,
            0xffff_5bb1,
            0x895c_d7be,
            0x6b90_1122,
            0xfd98_7193,
            0xa679_438e,
            0x49b4_0821,
            0xf61e_2562,
            0xc040_b340,
            0x265e_5a51,
            0xe9b6_c7aa,
            0xd62f_105d,
            0x0244_1453,
            0xd8a1_e681,
            0xe7d3_fbc8,
            0x21e1_cde6,
            0xc337_07d6,
            0xf4d5_0d87,
            0x455a_14ed,
            0xa9e3_e905,
            0xfcef_a3f8,
            0x676f_02d9,
            0x8d2a_4c8a,
            0xfffa_3942,
            0x8771_f681,
            0x6d9d_6122,
            0xfde5_380c,
            0xa4be_ea44,
            0x4bde_cfa9,
            0xf6bb_4b60,
            0xbebf_bc70,
            0x289b_7ec6,
            0xeaa1_27fa,
            0xd4ef_3085,
            0x0488_1d05,
            0xd9d4_d039,
            0xe6db_99e5,
            0x1fa2_7cf8,
            0xc4ac_5665,
            0xf429_2244,
            0x432a_ff97,
            0xab94_23a7,
            0xfc93_a039,
            0x655b_59c3,
            0x8f0c_cc92,
            0xffef_f47d,
            0x8584_5dd1,
            0x6fa8_7e4f,
            0xfe2c_e6e0,
            0xa301_4314,
            0x4e08_11a1,
            0xf753_7e82,
            0xbd3a_f235,
            0x2ad7_d2bb,
            0xeb86_d391,
        ];

        let mut m = [0u32; 16];
        for (idx, chunk) in block.as_chunks::<4>().0.iter().enumerate() {
            m[idx] = u32::from_le_bytes(*chunk);
        }

        let [mut a, mut b, mut c, mut d] = self.state;
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = temp;
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{Md5Hasher, compute_file_checksums};

    #[test]
    fn md5_matches_official_rfc1321_test_vectors() {
        let cases = [
            ("", "d41d8cd98f00b204e9800998ecf8427e"),
            ("a", "0cc175b9c0f1b6a831c399e269772661"),
            ("abc", "900150983cd24fb0d6963f7d28e17f72"),
            ("message digest", "f96b697d7cb7938d525a2f31aaf161d0"),
            (
                "abcdefghijklmnopqrstuvwxyz",
                "c3fcd3d76192e4007dfb496cca67e13b",
            ),
            (
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
                "d174ab98d277d9f5a5611c2c9f419d9f",
            ),
        ];
        for (input, expected) in cases {
            let mut h = Md5Hasher::new();
            h.update(input.as_bytes());
            assert_eq!(hex::encode(h.finalize()), expected, "failed for {input:?}");
        }
    }

    #[test]
    fn computes_streaming_sha256_and_md5_for_file() {
        let dir = std::env::temp_dir().join(format!("kestrel-hash-{}", Uuid::new_v4()));
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("sample.txt");
        let _ = fs::write(&file, b"abc");

        let res = compute_file_checksums(&file);
        assert!(res.is_ok());
        if let Ok(hash) = res {
            assert_eq!(hash.file_size_bytes, 3);
            assert_eq!(
                hash.sha256,
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            );
            assert_eq!(hash.md5, "900150983cd24fb0d6963f7d28e17f72");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
