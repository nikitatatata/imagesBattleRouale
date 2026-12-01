import re
import xml.etree.ElementTree as ET

MAX_SVG_BYTES = 512 * 1024  # 512 KB

ALLOWED_TAGS = {
    "svg",
    "g",
    "path",
    "circle",
    "ellipse",
    "rect",
    "line",
    "polyline",
    "polygon",
}

ALLOWED_ATTRS = {
    "viewBox",
    "width",
    "height",
    "preserveAspectRatio",
    "d",
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-opacity",
    "stroke-dasharray",
    "opacity",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "points",
    "transform",
}

DANGEROUS_VALUE_RE = re.compile(r"(javascript:|data:|vbscript:|expression\s*\(|url\s*\()", re.IGNORECASE)


def _local_name(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[1]
    return tag


def _sanitize_element(elem: ET.Element) -> ET.Element | None:
    tag = _local_name(elem.tag)
    if tag not in ALLOWED_TAGS:
        return None

    clean_attrs: dict[str, str] = {}
    for raw_key, raw_value in elem.attrib.items():
        key = _local_name(raw_key)
        if key.lower().startswith("on"):
            continue
        if key not in ALLOWED_ATTRS:
            continue
        if DANGEROUS_VALUE_RE.search(raw_value):
            continue
        clean_attrs[key] = raw_value

    if tag == "svg":
        clean_attrs["xmlns"] = "http://www.w3.org/2000/svg"

    clean_elem = ET.Element(tag, clean_attrs)
    for child in elem:
        clean_child = _sanitize_element(child)
        if clean_child is not None:
            clean_elem.append(clean_child)

    return clean_elem


def sanitize_svg(raw_svg: str) -> str:
    if not raw_svg or not raw_svg.strip():
        raise ValueError("Empty SVG")

    if len(raw_svg.encode("utf-8")) > MAX_SVG_BYTES:
        raise ValueError("SVG exceeds maximum allowed size")

    # Reject XML entity declarations / DOCTYPE to prevent XXE / billion laughs
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", raw_svg, re.IGNORECASE):
        raise ValueError("DOCTYPE and ENTITY declarations are not allowed in SVG")

    try:
        root = ET.fromstring(raw_svg)
    except ET.ParseError as exc:
        raise ValueError(f"Invalid SVG XML: {exc}") from exc

    if _local_name(root.tag) != "svg":
        raise ValueError("Root element must be <svg>")

    clean_root = _sanitize_element(root)
    if clean_root is None:
        raise ValueError("SVG could not be sanitized")

    return ET.tostring(clean_root, encoding="unicode")
