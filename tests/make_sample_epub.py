"""Builds small EPUB files for testing: an EPUB 3 book (nav TOC, cover, footnote markers)
and an EPUB 2 book (NCX TOC only). Usage: python3 tests/make_sample_epub.py OUT_DIR"""
import sys, zipfile, io, os
from pathlib import Path

PARA = ("The lighthouse keeper climbed the stairs every evening, counting each step aloud. "
        "Mr. Hale never lost count—not once in forty years. "
        "Some nights the fog was so thick that the beam seemed to stop an arm's length from the glass. ")

def chapter(title, n, note=False):
    paras = "\n".join(f"<p>{PARA}Paragraph {i + 1} of {title.lower()}.</p>" for i in range(n))
    sup = '<p>A claim with a footnote<sup><a href="#fn1" epub:type="noteref">1</a></sup> marker.</p>' if note else ""
    aside = '<aside epub:type="footnote" id="fn1"><p>This footnote should not be read.</p></aside>' if note else ""
    return f"""<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>{title}</title><style>p{{margin:0}}</style></head>
<body><section><h1>{title}</h1>{sup}{paras}{aside}</section></body></html>"""

CONTAINER = """<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"""

def png_bytes():
    try:
        from PIL import Image
        im = Image.new("RGB", (400, 600), (40, 70, 110))
        b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()
    except ImportError:
        return None

def write(path, files):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        for name, data in files.items():
            z.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)

def epub3(path):
    titles = ["The Stairs", "The Fog", "The Ship"]
    cover = png_bytes()
    items = "".join(f'<item id="c{i}" href="text/ch{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(3))
    spine = "".join(f'<itemref idref="c{i}"/>' for i in range(3))
    opf = f"""<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">urn:uuid:test-3</dc:identifier>
    <dc:title>The Keeper of the Light</dc:title><dc:creator>A. Tester</dc:creator><dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="coverpage" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
    {'<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>' if cover else ''}
    {items}
  </manifest>
  <spine><itemref idref="coverpage"/>{spine}</spine>
</package>"""
    nav = """<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>""" + "".join(f'<li><a href="text/ch{i}.xhtml">{t}</a></li>' for i, t in enumerate(titles)) + "</ol></nav></body></html>"
    files = {"META-INF/container.xml": CONTAINER, "OEBPS/content.opf": opf, "OEBPS/nav.xhtml": nav,
             "OEBPS/text/cover.xhtml": '<html xmlns="http://www.w3.org/1999/xhtml"><body><img src="../images/cover.png"/></body></html>'}
    if cover: files["OEBPS/images/cover.png"] = cover
    for i, t in enumerate(titles):
        files[f"OEBPS/text/ch{i}.xhtml"] = chapter(t, 6, note=(i == 0))
    write(path, files)

def epub2(path):
    titles = ["Morning", "Evening"]
    items = "".join(f'<item id="c{i}" href="c{i}.html" media-type="application/xhtml+xml"/>' for i in range(2))
    opf = f"""<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Old Format Book</dc:title><dc:identifier id="id">x</dc:identifier></metadata>
  <manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>{items}</manifest>
  <spine toc="ncx">{''.join(f'<itemref idref="c{i}"/>' for i in range(2))}</spine>
</package>"""
    ncx = """<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>""" + "".join(
        f'<navPoint id="n{i}" playOrder="{i+1}"><navLabel><text>{t}</text></navLabel><content src="c{i}.html"/></navPoint>' for i, t in enumerate(titles)) + "</navMap></ncx>"
    files = {"META-INF/container.xml": CONTAINER, "OEBPS/content.opf": opf, "OEBPS/toc.ncx": ncx}
    for i, t in enumerate(titles):
        # deliberately sloppy HTML (unclosed <p>) so the HTML fallback parser is exercised
        files[f"OEBPS/c{i}.html"] = f"<html><body><h2>{t}</h2><p>{PARA}<p>Short closing line &amp; done.</body></html>"
    write(path, files)

if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    epub3(out / "keeper.epub")
    epub2(out / "old-format.epub")
    print("wrote", out / "keeper.epub", out / "old-format.epub")
