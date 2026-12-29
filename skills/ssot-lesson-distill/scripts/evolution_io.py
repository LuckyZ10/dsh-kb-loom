"""进化 I/O:写 CHANGELOG 条目 + 写结构化提议。"""
import argparse, json, pathlib, sys


def append_changelog(changelog_path, entry: dict) -> None:
    p = pathlib.Path(changelog_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    block = (
        f"\n## [{entry['date']}] source: {entry['source']} | {entry['category']}\n"
        f"- 教训:{entry['lesson']}\n"
        f"- 变更:{entry['change']}\n"
        f"- 自测:{entry['test_result']}\n"
        f"- 批准:{entry['approver']}\n"
    )
    with p.open("a", encoding="utf-8") as f:
        f.write(block)


def write_proposal(proposals_dir, proposal: dict) -> pathlib.Path:
    d = pathlib.Path(proposals_dir)
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"{proposal['id']}.md"
    body = (
        f"# 提议 {proposal['id']} [{proposal['date']}]\n"
        f"- 来源文章:{proposal['source']}\n"
        f"- 类别:{proposal['category']}\n"
        f"- 目标文件:{proposal['target']}\n"
        f"- 理由:{proposal['rationale']}\n\n"
        f"## 旧\n```\n{proposal['diff_old']}\n```\n\n"
        f"## 新\n```\n{proposal['diff_new']}\n```\n\n"
        f"- [ ] 人工批准后执行(经 smoke_evolution.py 自测)"
    )
    path.write_text(body, encoding="utf-8")
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", required=True, choices=["changelog", "proposal"])
    ap.add_argument("--file")
    ap.add_argument("--dir", dest="dirp")
    ap.add_argument("--json", required=True)
    a = ap.parse_args()
    data = json.loads(a.json)
    # 模式相关的必填校验:避免传 None 给 pathlib.Path 触发晦涩 TypeError
    if a.mode == "changelog" and not a.file:
        print("error: --mode changelog 需要 --file 参数", file=sys.stderr)
        sys.exit(2)
    if a.mode == "proposal" and not a.dirp:
        print("error: --mode proposal 需要 --dir 参数", file=sys.stderr)
        sys.exit(2)
    if a.mode == "changelog":
        append_changelog(a.file, data)
    else:
        write_proposal(a.dirp, data)


if __name__ == "__main__":
    main()
