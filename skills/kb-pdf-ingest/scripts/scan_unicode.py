import re, sys
sys.stdout.reconfigure(encoding='utf-8')  # GBK 控制台打印 ⊗ 等字符会 UnicodeEncodeError(2026-08-24)

if len(sys.argv) < 2:
    print('Usage: python scan_unicode.py <markdown-path>', file=sys.stderr)
    sys.exit(2)
p = sys.argv[1]
raw = open(p, encoding='utf-8').read()

# Strip fenced code blocks
no_fence = re.sub(r'```.*?```', '', raw, flags=re.DOTALL)
# Strip inline code
no_code = re.sub(r'`[^`\n]*`', '', no_fence)
# Strip block math $$...$$
no_block = re.sub(r'\$\$.*?\$\$', '', no_code, flags=re.DOTALL)
# Strip inline math $...$
no_inline = re.sub(r'\$[^$\n]*\$', '', no_block)

hits = {}
for ch in no_inline:
    cp = ord(ch)
    name = None
    if 0x2190 <= cp <= 0x21ff: name = 'arrow'
    elif 0x2200 <= cp <= 0x22ff: name = 'mathop'
    elif cp in (0xb2, 0xb3, 0xb9) or 0x2070 <= cp <= 0x2079: name = 'superscript'
    elif 0x2080 <= cp <= 0x2089: name = 'subscript'
    elif 0x0391 <= cp <= 0x03c9: name = 'greek'
    elif cp in (0xff1d, 0xff0b, 0xff0d, 0xff1c, 0xff1e): name = 'fullwidth_math'  # ＝＋－＜＞ (2026-09-15 R5 发现 U+FF1D 漏网)
    elif cp == 0xb0 or 0xbc <= cp <= 0xbe or cp in (0xd7, 0xf7): name = 'latin1_math'  # ° ¼½¾ ×÷ (2026-10-12 R5 发现 ½ U+00BD 漏网;° 为 R2 手查盲区,一并固化)
    if name:
        hits.setdefault(name, []).append(ch)

print('=== Bare unicode math (after stripping math/code) ===')
if not hits:
    print('  CLEAN')
for k, v in hits.items():
    print(' ', k, len(v), repr(''.join(sorted(set(v)))))

# Also: show each occurrence with context
print('\n=== Contexts ===')
for ch in no_inline:
    cp = ord(ch)
    if (0x2190 <= cp <= 0x21ff or 0x2200 <= cp <= 0x22ff or
            cp in (0xb2, 0xb3, 0xb9) or 0x2070 <= cp <= 0x2079 or
            0x2080 <= cp <= 0x2089 or 0x0391 <= cp <= 0x03c9 or
            cp in (0xff1d, 0xff0b, 0xff0d, 0xff1c, 0xff1e) or
            cp == 0xb0 or 0xbc <= cp <= 0xbe or cp in (0xd7, 0xf7)):
        idx = no_inline.find(ch)
        print('  char=', repr(ch), 'context=', repr(no_inline[max(0, idx - 20):idx + 20]))

# Now citation analysis — find all [n] or [n, m] in body
# strip out references section
body = raw.split('## 参考文献')[0]
cits = re.findall(r'\[([0-9,\s\-]+)\]', body)
nums = set()
for c in cits:
    for part in c.split(','):
        part = part.strip()
        if part.isdigit():
            nums.add(int(part))
print('\n=== Citations in body ===')
print('Unique numbers cited:', sorted(nums))
print('Count of citation groups:', len(cits))

# Check $ balance
dollar_outside_code = no_fence
# count $ not part of $$
inline_dollar = len(re.findall(r'(?<!\$)\$(?!\$)', dollar_outside_code))
double_dollar = len(re.findall(r'\$\$', dollar_outside_code))
print('\n=== Dollar balance ===')
print('$$ count (should be even):', double_dollar, 'even=', double_dollar % 2 == 0)
print('Single $ count (incl those in $$):', inline_dollar)

# Image alts
print('\n=== Image markdown lines ===')
for line in raw.splitlines():
    if line.startswith('!'):
        print(' ', repr(line))
