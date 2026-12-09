"""Refresh the static explorer's Cargo metadata, its copy of the book, and the code the book links to."""

import argparse
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUTPUT = HERE / "workspace.js"
BOOK = HERE / "book.js"
SNIPPETS = HERE / "snippets.js"

# A link to a whole file shows the file if it is at most this long. A longer file is better browsed
# on GitHub, and would make every reader download it.
WHOLE_FILE_LINES = 300
SHOWN_AS_CODE = {".rs", ".toml", ".yml", ".yaml", ".sh"}

LINK = re.compile(r"\[((?:[^[\]]|\[[^\]]*\])+)\]\(([^)\s]+)\)")
DEFINITION = re.compile(r"^\s{0,3}\[([^\]]+)\]:\s*(\S*)\s*$")
LINE_ANCHOR = re.compile(r"L(\d+)(?:-L(\d+))?")
# Words that open an item. A field or a variant has none of them, and ends at its comma.
ITEM_KEYWORD = re.compile(r"\b(fn|impl|struct|enum|trait|mod|const|static|type|union|macro_rules)\b")
CHAR_LITERAL = re.compile(r"'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|.)|[^\\'])'")
RAW_STRING = re.compile(r"b?r(#*)\"")
# A book link that starts one of the playground's scenarios, which its page defines.
# The book links to the published playground, which the explorer swaps for the one beside it.
PLAYGROUND_URL = "https://theinterfold.github.io/ciphernode/playground/"
SCENARIO_LINK = re.compile(re.escape(PLAYGROUND_URL) + r"#scenario/([\w-]+)")
FENCE = re.compile(r"\s*(`{3,}|~{3,})(.*)$")
PLAYGROUND_PAGE = ROOT / "playground/web/app.js"
GUIDE = HERE / "guide.js"
# The playground's links to a section of the book: `link("03-the-protocol", "2-shares", …)` in its
# view of the protocol, and `["03-the-protocol", "2-shares", …]` in its page.
SECTION_LINK = re.compile(r'(?:link\(|\[)\s*"(readme|\d\d-[\w-]+|appendix-[\w-]+)",\s*"([\w-]+)",')
SECTION_LINKERS = [ROOT / "playground/src/view.rs", PLAYGROUND_PAGE]


def workspace_crates():
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--no-deps", "--format-version", "1", "--locked", "--offline"],
        cwd=ROOT,
    ))
    crates = {}
    for package in metadata["packages"]:
        normal = [dep for dep in package["dependencies"] if dep["kind"] is None]
        names = {dep["name"] for dep in normal}
        required = {dep["name"] for dep in normal if not dep["optional"]}
        crates[package["name"]] = {
            "description": package["description"],
            "source": Path(package["manifest_path"]).relative_to(ROOT).as_posix(),
            "dependencies": sorted(names),
            "optional": sorted(names - required),
        }
    return crates


def book_chapters():
    chapters = {}
    for path in sorted((ROOT / "docs/book").glob("[0-9][0-9]-*.md")):
        heading, lead, _ = path.read_text(encoding="utf-8").split("\n\n", 2)
        title = re.fullmatch(r"# (\d+)\. (.+)", heading)
        quote = " ".join(line.removeprefix("> ") for line in lead.splitlines())
        part, separator, excerpt = quote.partition(".** ")
        if not title or not separator or not part.startswith("**Part "):
            raise ValueError(f"{path.name}: expected a numbered chapter with an opening quotation")
        chapters[title[1]] = {
            "title": title[2],
            "excerpt": excerpt.replace("`", ""),
            "source": path.relative_to(ROOT).as_posix(),
        }
    return chapters


def book_pages():
    """Every page of the book in reading order, as Markdown without its title line."""
    book = ROOT / "docs/book"
    paths = [
        book / "README.md",
        *sorted(book.glob("[0-9][0-9]-*.md")),
        *sorted(book.glob("appendix-*.md")),
    ]
    pages = {}
    for path in paths:
        heading, _, text = path.read_text(encoding="utf-8").partition("\n\n")
        title = re.fullmatch(r"# (?:(\d+|Appendix [A-Z])\. )?(.+)", heading)
        if not title:
            raise ValueError(f"{path.name}: expected a title line")
        pages[path.stem.lower()] = {
            "title": title[2],
            "marker": (title[1] or "").removeprefix("Appendix "),
            "source": path.relative_to(ROOT).as_posix(),
            "text": text,
        }
    return pages


def fenced_lines(text):
    """Each line of a page, and whether it is fenced code, its fences included. A fence of backticks
    or tildes is closed only by one of the same character, at least as long, with nothing after it."""
    fence = None
    for line in text.splitlines():
        marker = FENCE.match(line)
        if fence is None:
            # A backtick fence's info string has no backticks, or the line is inline code.
            opens = marker and not (marker[1][0] == "`" and "`" in marker[2])
            fence = marker[1] if opens else None
            yield line, bool(opens)
        else:
            closes = marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence)
            if closes and not marker[2].strip():
                fence = None
            yield line, True


def book_links():
    """Every link in the book as (page, label, target), from inline links and reference definitions,
    outside fenced code."""
    for path in sorted((ROOT / "docs/book").glob("*.md")):
        text = path.read_text(encoding="utf-8")
        prose = ["" if fenced else line for line, fenced in fenced_lines(text)]
        for i, line in enumerate(prose):
            definition = DEFINITION.match(line)
            if not definition:
                continue
            label, target = definition.groups()
            # A long target can wrap onto the next, indented line.
            if not target and i + 1 < len(prose) and re.fullmatch(r"\s+\S+\s*", prose[i + 1]):
                target = prose[i + 1].strip()
            if target:
                yield path.name, label, target
        for label, target in LINK.findall("\n".join(prose)):
            yield path.name, " ".join(label.split()), target


def repository_target(target):
    """A link's file in this repository and its fragment. None for a page of the book or another site."""
    url = urlsplit(target)
    if url.scheme or url.netloc or not url.path:
        return None
    path = (ROOT / "docs/book" / unquote(url.path)).resolve()
    if not path.is_relative_to(ROOT) or path.is_relative_to(ROOT / "docs/book"):
        return None
    return path, url.fragment


def symbol(label):
    """The name a code label promises on its line: [`Node::rank`] promises `rank`. None for prose."""
    code = re.fullmatch(r"`([^`]+)`", label.strip())
    if not code:
        return None
    name = re.sub(r"[<(!].*$", "", code[1].split("::")[-1]).strip()
    return name if re.fullmatch(r"[A-Za-z_]\w*", name) else None


def item_end(lines, first):
    """The last line of the Rust item that starts on line `first`: its closing brace, or the `;` that
    ends it. A field or a variant ends at its comma, past a named field's generic arguments, which
    rustfmt can put on lines of their own. Strings, characters and comments are skipped."""
    head = re.sub(r"\bpub\s*\([^)]*\)", "pub", lines[first])
    is_item = ITEM_KEYWORD.search(re.split(r"[{(]", head)[0])
    # In a named field's type, < and > are generic brackets, or the -> of a function's type. In a
    # variant's discriminant they could be shifts.
    field = not is_item and re.match(r"\s*(?:pub\s+)?\w+\s*:(?!:)", head)
    depth, opened, closing, block, angle = 0, False, None, 0, 0
    for end in range(first, min(len(lines), first + 800)):
        line, k, last = lines[end], 0, ""
        while k < len(line):
            if block:
                if line.startswith("*/", k):
                    block, k = block - 1, k + 2
                elif line.startswith("/*", k):
                    block, k = block + 1, k + 2
                else:
                    k += 1
            elif closing:
                if line.startswith(closing, k):
                    k += len(closing)
                    closing = None
                    last = '"'
                elif line[k] == "\\" and closing == '"':
                    k += 2
                else:
                    k += 1
            elif line.startswith("//", k):
                break
            elif line.startswith("/*", k):
                block, k = 1, k + 2
            elif (raw := RAW_STRING.match(line, k)) and not re.match(r"\w", line[k - 1 : k]):
                closing, k = '"' + raw[1], raw.end()
            elif line[k] == '"':
                closing, k = '"', k + 1
            elif line[k] == "'":
                literal = CHAR_LITERAL.match(line, k)
                k = literal.end() if literal else k + 1
                last = "'"
            else:
                char = line[k]
                if char in "{[(":
                    depth += 1
                    opened |= char == "{"
                elif char in "}])":
                    depth -= 1
                elif field and char == "<":
                    angle += 1
                elif field and char == ">" and line[k - 1 : k] != "-":
                    angle = max(0, angle - 1)
                if not char.isspace():
                    last = char
                k += 1
        if opened and depth <= 0:
            return end
        if not opened and depth == 0 and angle == 0 and (last == ";" or (last == "," and not is_item)):
            return end
    return min(len(lines), first + 800) - 1


def code_snippets():
    """The code each link from the book into this repository shows beside the text: the item on a
    linked line, with its doc comments and attributes, or a whole short file. Also every link that no
    longer points at what it names."""
    found, stale = {}, []
    for page, label, target in book_links():
        resolved = repository_target(target)
        if not resolved:
            continue
        path, fragment = resolved
        if not path.exists():
            stale.append(f"{page}: {target} does not exist")
            continue
        anchor = LINE_ANCHOR.fullmatch(fragment)
        if path.is_dir() or (fragment and not anchor) or path.suffix not in SHOWN_AS_CODE:
            continue
        key = path.relative_to(ROOT).as_posix() + (f"#{fragment}" if fragment else "")
        lines = path.read_text(encoding="utf-8").splitlines()
        if not anchor:
            if len(lines) <= WHOLE_FILE_LINES:
                found[key] = {"start": 1, "text": "\n".join(lines)}
            continue
        # A line, or a range of lines, that the file has: L0, a range backwards, or one past the
        # end would show nothing, or less than it says.
        first, last = int(anchor[1]), int(anchor[2] or anchor[1])
        if not 1 <= first <= last <= len(lines):
            stale.append(f"{page}: [{label}] points to {key}, not a line or range of its {len(lines)}")
            continue
        first -= 1
        name = symbol(label)
        if name and not re.search(rf"\b{name}\b", lines[first]):
            line = lines[first].strip()
            stale.append(f"{page}: [{label}] points to {key}, which is not `{name}`: {line}")
            continue
        start = first
        while start > 0 and re.match(r"\s*(///|#!?\[)", lines[start - 1]):
            start -= 1
        end = last - 1 if anchor[2] else item_end(lines, first)
        item = lines[start : end + 1]
        # A method keeps its line numbers but not the indentation of its impl block.
        indent = min((len(line) - len(line.lstrip()) for line in item if line.strip()), default=0)
        text = "\n".join(line[indent:] for line in item)
        found[key] = {"start": start + 1, "anchor": first + 1, "text": text}
    return dict(sorted(found.items(), key=lambda entry: snippet_order(entry[0]))), stale


def missing_scenarios():
    """Every book link to a playground scenario that the playground's page does not define, or that
    goes to another playground than the published one."""
    source = PLAYGROUND_PAGE.read_text(encoding="utf-8")
    listing = re.search(r"^const SCENARIOS = \[(.*?)^\];", source, re.S | re.M)
    known = set(re.findall(r'^\s*id: "([\w-]+)",', listing[1], re.M)) if listing else set()
    page = PLAYGROUND_PAGE.relative_to(ROOT)
    problems = []
    for name, label, target in book_links():
        link = SCENARIO_LINK.fullmatch(target)
        if not link and "#scenario/" in target:
            problems.append(f"{name}: [{label}] starts a scenario at {target}, not at {PLAYGROUND_URL}")
        elif link and link[1] not in known:
            problems.append(f"{name}: [{label}] starts the scenario `{link[1]}`, which {page} does not define")
    return problems


def section_anchors(text):
    """The anchors the explorer gives a page's headings, GitHub's way: lower case, punctuation
    dropped, spaces as hyphens, and a repeated heading numbered."""
    anchors, seen = set(), {}
    for line, fenced in fenced_lines(text):
        heading = None if fenced else re.match(r"#{1,6}\s+(.*)$", line)
        if not heading:
            continue
        words = re.sub(r"\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])?", r"\1", heading[1])
        words = re.sub(r"(?<!\w)_(.+?)_(?!\w)", r"\1", words.replace("`", "").replace("**", ""))
        base = re.sub(r"\s", "-", re.sub(r"[^\w\s-]", "", words.strip().lower()))
        anchors.add(f"{base}-{seen[base]}" if seen.get(base) else base)
        seen[base] = seen.get(base, 0) + 1
    return anchors


def missing_sections():
    """Every link from the playground or the explorer's guide to a chapter or section of the book
    that the book does not have."""
    pages = {page: section_anchors(item["text"]) for page, item in book_pages().items()}
    chapters = {number: Path(item["source"]).stem.lower() for number, item in book_chapters().items()}
    problems = []
    for source in SECTION_LINKERS:
        for page, section in SECTION_LINK.findall(source.read_text(encoding="utf-8")):
            if section not in pages.get(page, set()):
                where = source.relative_to(ROOT)
                problems.append(f"{where}: {page}#{section} is not a section of the book")
    guide = GUIDE.read_text(encoding="utf-8")
    for number in re.findall(r'\["[^"]+", (\d+)\]', guide):
        if number not in chapters:
            problems.append(f"docs/explorer/guide.js: a crate names chapter {number}, which is gone")
    for name, body in re.findall(r"^  (\w+): \{(.*?)^  \},", guide, re.S | re.M):
        number = re.search(r"chapter: (\d+)", body)[1]
        section = re.search(r'section: "([\w-]+)"', body)
        if number not in chapters:
            problems.append(f"docs/explorer/guide.js: {name} names chapter {number}, which is gone")
        elif section and section[1] not in pages[chapters[number]]:
            problems.append(f"docs/explorer/guide.js: {name} names {section[1]}, not a section of chapter {number}")
    return problems


def missing_book_targets():
    """Every link from a page of the book to a page or a section the book does not have, and every
    two reference labels on a page that Markdown takes for one: it matches them without case."""
    book = ROOT / "docs/book"
    pages = {page: section_anchors(item["text"]) for page, item in book_pages().items()}
    problems, labels = [], {}
    for name, label, target in book_links():
        url = urlsplit(target)
        if url.scheme or url.netloc:
            continue
        path = (book / unquote(url.path)).resolve() if url.path else book / name
        if not path.is_relative_to(book):
            continue
        if not path.exists():
            problems.append(f"{name}: [{label}] links to {target}, which the book does not have")
        elif url.fragment and path.suffix == ".md":
            if url.fragment not in pages.get(path.stem.lower(), set()):
                problems.append(f"{name}: [{label}] links to {target}, not a section of {path.name}")
    for path in sorted(book.glob("*.md")):
        text = path.read_text(encoding="utf-8")
        for line, fenced in fenced_lines(text):
            definition = None if fenced else DEFINITION.match(line)
            if not definition:
                continue
            label = definition[1]
            key = (path.name, " ".join(label.split()).casefold())
            if key in labels and labels[key] != label:
                problems.append(f"{path.name}: [{label}] and [{labels[key]}] are one label to Markdown")
            labels.setdefault(key, label)
    return problems


def snippet_order(key):
    """By file, then by line, so a diff of snippets.js follows the files."""
    path, _, fragment = key.partition("#")
    anchor = LINE_ANCHOR.fullmatch(fragment)
    return path, int(anchor[1]) if anchor else 0


def script(name, comment, data):
    return f"// Generated by generate.py from {comment}.\nconst {name} = " + json.dumps(
        data, ensure_ascii=False, indent=2
    ) + ";\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="report stale data without writing")
    args = parser.parse_args()
    snippets, stale = code_snippets()
    stale += missing_scenarios() + missing_sections() + missing_book_targets()
    if stale:
        parser.exit(1, "Links that no longer point at what they name:\n" + "\n".join(stale) + "\n")
    workspace = {"crates": workspace_crates(), "chapters": book_chapters()}
    outputs = {
        OUTPUT: script("workspace", "Cargo and docs/book/", workspace),
        BOOK: script("book", "docs/book/", book_pages()),
        SNIPPETS: script("snippets", "the code docs/book/ links to", snippets),
    }
    if args.check:
        stale = [p.name for p, s in outputs.items() if not p.exists() or p.read_text("utf-8") != s]
        if stale:
            parser.exit(1, f"Stale: {', '.join(stale)}. Run python3 docs/explorer/generate.py\n")
    else:
        for path, text in outputs.items():
            path.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
