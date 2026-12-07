#!/usr/bin/env python3
"""Builds the published site: the architecture explorer with the book, and the playground, whose
world runs in each visitor's browser.

    python3 docs/site.py [--out DIR]

The site goes to target/site unless --out names another directory, which must be new, empty, or
an earlier build: the build deletes it first. Serve it with any static
server, as `python3 -m http.server -d target/site`. Building the playground's world takes
wasm-pack and the wasm32-unknown-unknown target.

On the site, the playground has no server. Its page starts a worker that runs a world of its own,
the playground's Rust built to WebAssembly, so each page, and each visitor, has a fresh world, and
saved runs stay in that visitor's browser.
"""

import argparse
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXPLORER = ROOT / "docs/explorer"
PLAYGROUND = ROOT / "playground"

# What the build puts in the site's own page, to know its output again: the build deletes only a
# directory that holds it.
MARK = '<meta name="generator" content="ciphernode docs/site.py" />'
# Where the site goes by default: an output folder of this repository's build.
DEFAULT_OUT = ROOT / "target/site"
# The page that builds from before the mark wrote, which a cache of target/ can still hold. A build
# of then is known by it, to the byte.
UNMARKED_HOME = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Ciphernode v2</title>
    <meta http-equiv="refresh" content="0; url=explorer/" />
    <link rel="icon" type="image/svg+xml" href="explorer/favicon.svg" />
  </head>
  <body>
    <p>
      <a href="explorer/">The Ciphernode v2 book and architecture explorer</a> ·
      <a href="playground/">The playground</a>
    </p>
  </body>
</html>
"""

# The site's own address opens the explorer, where the book starts.
HOME = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    {MARK}
    <title>Ciphernode v2</title>
    <meta http-equiv="refresh" content="0; url=explorer/" />
    <link rel="icon" type="image/svg+xml" href="explorer/favicon.svg" />
  </head>
  <body>
    <p>
      <a href="explorer/">The Ciphernode v2 book and architecture explorer</a> ·
      <a href="playground/">The playground</a>
    </p>
  </body>
</html>
"""


def copy(source, target, patterns):
    """The files under `source` that match `patterns`, at the same places under `target`."""
    for pattern in patterns:
        for path in sorted(source.glob(pattern)):
            if path.is_file():
                destination = target / path.relative_to(source)
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, destination)


def clear(out):
    """Removes an earlier build at `out`. Anything else there stops the build: a wrong --out, such
    as the checkout or a directory in it, must not be deleted with it."""
    if not out.exists():
        return
    if not out.is_dir():
        raise SystemExit(f"{out} is a file: name a directory for the site")
    owned = built(out) or not any(out.iterdir())
    if out == ROOT or out in ROOT.parents or not owned:
        raise SystemExit(
            f"{out} holds something other than an earlier build of the site, and the build would "
            "delete it: name a new directory, an empty one, or one it built"
        )
    shutil.rmtree(out)


def built(out):
    """Whether a directory holds a build of the site: its own page carries the build's mark, or is
    the page of a build from before the mark. The bytes are compared as they are: reading them as
    text would take another page's line endings for ours."""
    home = out / "index.html"
    if not home.is_file():
        return False
    data = home.read_bytes()
    return MARK.encode() in data or data == UNMARKED_HOME.encode()


def mark(page, old, new):
    """Changes one attribute of a page, which must have it exactly once."""
    text = page.read_text(encoding="utf-8")
    if text.count(old) != 1:
        raise SystemExit(f"{page.name}: expected {old!r} once")
    page.write_text(text.replace(old, new), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="where the site goes")
    out = parser.parse_args().out.resolve()
    clear(out)
    # The site's own page first, which marks the directory as a build, finished or not.
    out.mkdir(parents=True)
    (out / "index.html").write_text(HOME, encoding="utf-8")

    # The explorer, whose playground links go to the playground beside it.
    explorer = out / "explorer"
    copy(EXPLORER, explorer, ["*.html", "*.js", "*.css", "*.svg", "fonts/*"])
    mark(explorer / "index.html", '<html lang="en">', '<html lang="en" data-playground="../playground/">')

    # The playground's page, in the browser's mode, with the explorer's fonts and icon.
    playground = out / "playground"
    copy(PLAYGROUND / "web", playground, ["*.html", "*.js", "*.css"])
    copy(EXPLORER, playground, ["favicon.svg", "fonts/*"])
    mark(playground / "index.html", 'data-world="server"', 'data-world="browser"')

    # Its world, as WebAssembly, which worker.js loads.
    subprocess.run(
        [
            "wasm-pack", "build", str(PLAYGROUND), "--target", "web", "--release",
            "--no-typescript", "--no-pack", "--out-dir", str(playground / "pkg"), "--", "--locked",
        ],
        check=True,
    )
    (playground / "pkg/.gitignore").unlink(missing_ok=True)
    print(f"The site is in {out}")


if __name__ == "__main__":
    main()
