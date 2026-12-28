# -*- coding: utf-8 -*-
"""共享 slug 工具。保留拉丁字母数字与 CJK，去停用词，限长 ≤maxlen（Windows MAX_PATH 防护）。"""
import re, unicodedata

STOP = set("of the a an for and in on with by at to from et al".split())
_LIGATURES = [("ﬁ", "fi"), ("ﬂ", "fl"), ("ﬀ", "ff"), ("ﬃ", "ffi"), ("ﬄ", "ffl"),
              ("ﬆ", "st"), ("ﬅ", "ft")]


def slugify(text, maxlen=80):
    """生成 slug。中文标题也能用（保留 CJK）。"""
    if not text:
        return ""
    text = unicodedata.normalize("NFKD", text)
    for a, b in _LIGATURES:
        text = text.replace(a, b)
    text = text.lower()
    # 保留拉丁字母数字、CJK 汉字；其余归一为空格
    text = re.sub(r"[^a-z0-9一-鿿]+", " ", text)
    words = [w for w in text.split() if w and w not in STOP]
    s = "-".join(words).strip("-")
    return s[:maxlen].strip("-")


def chapter_slug(num, en, cn=None):
    s = slugify(en) or slugify(cn) or f"ch{num}"
    return f"{int(num):02d}-{s}"


def section_slug(sec, en, cn=None):
    """sec 形如 '1.1' → 前缀 '1.01'，使字典序=数字序。"""
    parts = sec.split(".")
    if len(parts) == 2:
        try:
            prefix = f"{int(parts[0])}.{int(parts[1]):02d}"
        except ValueError:
            prefix = sec
    else:
        prefix = sec
    s = slugify(en) or slugify(cn) or sec
    return f"{prefix}-{s}"


if __name__ == "__main__":
    import sys
    print(slugify(" ".join(sys.argv[1:]) or "Understanding Deep Learning"))
