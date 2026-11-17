#!/usr/bin/env python3
"""
B안 1단계: 아이폰 암호화 백업에서 Oura 앱 데이터를 꺼내 링 인증키가 있을 만한 곳을 찾는다.

- 백업 암호는 터미널에서 직접 입력받고 어디에도 저장하지 않는다.
- 꺼낸 파일은 tools/iphone-key/out/ (권한 0700, git 제외)에만 쓴다.
- 값(키)은 출력하지 않고, 후보 위치(파일·테이블·컬럼·plist 키 이름)만 보여준다.

macOS에서 백업 폴더를 읽으려면 터미널에 '전체 디스크 접근 권한'이 필요하다.

usage: tools/iphone-key/.venv/bin/python tools/iphone-key/extract.py [backup_dir]
"""
import getpass
import os
import plistlib
import sqlite3
import sys
from pathlib import Path

from iphone_backup_decrypt import EncryptedBackup

BACKUP_ROOT = Path.home() / "Library/Application Support/MobileSync/Backup"
OUT = Path(__file__).resolve().parent / "out"
HINTS = ("auth", "key", "ring", "secret")


def pick_backup() -> Path:
    if len(sys.argv) > 1:
        return Path(sys.argv[1])
    try:
        dirs = [d for d in BACKUP_ROOT.iterdir() if (d / "Manifest.plist").exists()]
    except PermissionError:
        sys.exit("백업 폴더를 읽을 수 없습니다. 시스템 설정 → 개인정보 보호 및 보안 → 전체 디스크 접근 권한에서 터미널을 허용하세요.")
    if not dirs:
        sys.exit(f"{BACKUP_ROOT} 에 백업이 없습니다. Finder에서 '로컬 백업 암호화'로 백업했는지 확인하세요.")
    return max(dirs, key=lambda d: (d / "Manifest.plist").stat().st_mtime)


def scan_sqlite(path: Path) -> list[str]:
    hits = []
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        for (table,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'"):
            cols = [r[1] for r in con.execute(f'PRAGMA table_info("{table}")')]
            for c in cols:
                if any(h in c.lower() for h in HINTS):
                    hits.append(f"  sqlite {path.name}: {table}.{c}")
        con.close()
    except sqlite3.DatabaseError:
        pass
    return hits


def scan_plist(path: Path) -> list[str]:
    try:
        data = plistlib.loads(path.read_bytes())
    except Exception:
        return []
    hits = []

    def walk(node, trail):
        if isinstance(node, dict):
            for k, v in node.items():
                if any(h in str(k).lower() for h in HINTS):
                    size = len(v) if isinstance(v, (bytes, str)) else type(v).__name__
                    hits.append(f"  plist {path.name}: {'/'.join(trail + [str(k)])} ({size})")
                walk(v, trail + [str(k)])
        elif isinstance(node, list):
            for i, v in enumerate(node):
                walk(v, trail + [str(i)])

    walk(data, [])
    return hits


def main() -> None:
    backup_dir = pick_backup()
    print(f"백업: {backup_dir}")
    backup = EncryptedBackup(backup_directory=str(backup_dir), passphrase=getpass.getpass("백업 암호: "))
    backup.test_decryption()

    with backup.manifest_db_cursor() as cur:
        cur.execute("SELECT domain, count(*) FROM Files WHERE lower(domain) LIKE '%oura%' GROUP BY domain")
        domains = cur.fetchall()
    if not domains:
        sys.exit("백업에 Oura 앱 데이터가 없습니다. (앱이 백업에서 제외됐거나 다른 기기의 백업일 수 있음)")
    for d, n in domains:
        print(f"도메인 {d}: 파일 {n}개")

    OUT.mkdir(mode=0o700, exist_ok=True)
    os.chmod(OUT, 0o700)
    backup.extract_files(domain_like="%oura%", relative_paths_like="%", output_folder=str(OUT),
                         preserve_folders=True, domain_subfolders=True)

    realms, hits = [], []
    for p in OUT.rglob("*"):
        if not p.is_file():
            continue
        if p.suffix == ".realm":
            realms.append(p)
        head = p.read_bytes()[:16]
        if head.startswith(b"SQLite format 3"):
            hits += scan_sqlite(p)
        elif head.startswith(b"bplist") or head.startswith(b"<?xml"):
            hits += scan_plist(p)

    print(f"\n꺼낸 파일: {OUT}")
    print("Realm DB:" if realms else "Realm DB 없음")
    for r in realms:
        print(f"  {r.relative_to(OUT)} ({r.stat().st_size} bytes)")
    print("키 후보 위치:" if hits else "SQLite/plist에서 키 이름 후보 없음")
    for h in hits:
        print(h)
    print("\n참고: 앱이 키를 iOS 키체인에 저장했다면 위에 안 보일 수 있습니다 (키체인은 별도 분석 필요).")


if __name__ == "__main__":
    main()
