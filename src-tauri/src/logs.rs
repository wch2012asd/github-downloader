//! 日志落盘：按日期分目录，便于按天排查。
//!
//! 目录结构：`<data_dir>/logs/YYYY-MM-DD/{engine,takeover,panic,torrent-engine}.log`
//!
//! 各写入点分散在 commands（前端日志缓冲）、engine::takeover（接管请求）、
//! lib（panic 与 librqbit tracing），统一走这里以保证路径与日期口径一致。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 今天的日期目录名（本地时区的 YYYY-MM-DD）。
pub fn today() -> String {
    format_date(SystemTime::now())
}

/// 指定文件的当日路径 `<data_dir>/logs/YYYY-MM-DD/<name>`（不创建目录）。
pub fn daily_path(data_dir: &Path, name: &str) -> PathBuf {
    data_dir.join("logs").join(today()).join(name)
}

/// 追加一行到当日文件；任何失败都静默（日志不能影响主流程）。
pub fn append(data_dir: &Path, name: &str, line: &str) {
    let path = daily_path(data_dir, name);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(f, "{line}");
    }
}

/// 按前端日志格式（`时间戳\t级别\t消息`）写一行到当日的 engine.log。
///
/// 后端产生的关键事件（任务创建、BT 会话参数等）走这里，
/// 这样界面里的「日志」面板无需区分来源即可统一展示。
pub fn append_engine(data_dir: &Path, level: &str, msg: &str) {
    append(
        data_dir,
        "engine.log",
        &format!("{}\t{level}\t{msg}", iso8601_utc(SystemTime::now())),
    );
}

/// UTC ISO8601（秒精度，形如 `2026-12-10T02:40:05Z`），与前端日志行的时间戳一致。
fn iso8601_utc(t: SystemTime) -> String {
    let secs = t
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let (hh, mm, ss) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

/// 最近一个含日志的日期目录（读日志时用：当天没有就看上一天）。
pub fn latest_dir(data_dir: &Path) -> Option<PathBuf> {
    let logs = data_dir.join("logs");
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(&logs)
        .ok()?
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| is_date_dir(n))
        })
        .collect();
    dirs.sort();
    dirs.pop()
}

fn is_date_dir(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// 把 SystemTime 格式化为本地时区的 YYYY-MM-DD。
///
/// 不引入 chrono：只做"距 Unix 纪元的天数 → 公历日期"的换算（Howard Hinnant 算法），
/// 再按本机时区偏移折算到当地日期。
fn format_date(t: SystemTime) -> String {
    let secs = t
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let local = secs + tz_offset_secs();
    // 本地日期：按 UTC 秒数向下取整到天
    let days = local.div_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 本机时区相对 UTC 的偏移（秒）。取不到时按 0（等效 UTC）处理。
#[cfg(windows)]
fn tz_offset_secs() -> i64 {
    // Windows: 用 GetTimeZoneInformation 拿 Bias/StandardBias（分钟，UTC = 本地 + bias）
    #[repr(C)]
    struct TzInfo {
        bias: i32,
        standard_name: [u16; 32],
        standard_date: [u16; 8],
        standard_bias: i32,
        daylight_name: [u16; 32],
        daylight_date: [u16; 8],
        daylight_bias: i32,
    }
    extern "system" {
        fn GetTimeZoneInformation(info: *mut TzInfo) -> u32;
    }
    // 0=TIME_ZONE_ID_UNKNOWN, 1=STANDARD, 2=DAYLIGHT
    let mut info = TzInfo {
        bias: 0,
        standard_name: [0; 32],
        standard_date: [0; 8],
        standard_bias: 0,
        daylight_name: [0; 32],
        daylight_date: [0; 8],
        daylight_bias: 0,
    };
    // SAFETY: info 是本地按 Windows 结构布局声明的缓冲区，大小与字段顺序匹配。
    let id = unsafe { GetTimeZoneInformation(&mut info) };
    let minutes = match id {
        2 => info.bias + info.daylight_bias,
        _ => info.bias + info.standard_bias,
    };
    -(minutes as i64) * 60
}

#[cfg(not(windows))]
fn tz_offset_secs() -> i64 {
    0
}

/// days（自 1970-01-01）→ (年, 月, 日)。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_matches_known_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
        assert_eq!(civil_from_days(20_000), (2024, 10, 4));
    }

    #[test]
    fn date_dir_shape() {
        assert!(is_date_dir("2026-12-10"));
        assert!(!is_date_dir("2026-12-1"));
        assert!(!is_date_dir("logs"));
        assert!(!is_date_dir("2026_12_10"));
    }
}