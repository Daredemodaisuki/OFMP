"""Archive a macOS bundle without dereferencing framework symlinks."""
from pathlib import Path
import os
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

bundle, output = map(Path, sys.argv[1:])
if not (bundle / 'Contents/MacOS/OFMP').is_file():
    raise SystemExit(f'Invalid application bundle: {bundle}')

temporary = output.with_suffix('.zip.tmp')
with ZipFile(temporary, 'w', ZIP_DEFLATED, compresslevel=6) as archive:
    for root, directories, files in os.walk(bundle):
        directories.sort()
        for name in sorted(directories + files):
            entry = Path(root) / name
            relative = entry.relative_to(bundle.parent).as_posix()
            if entry.is_symlink():
                link = ZipInfo(relative)
                link.create_system = 3
                link.external_attr = entry.lstat().st_mode << 16
                archive.writestr(link, os.readlink(entry))
            else:
                archive.write(entry, relative)
temporary.replace(output)
