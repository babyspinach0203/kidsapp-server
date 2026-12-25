#!/usr/bin/env python3
"""从 templates/ 下的模板生成 data/ 下的静态页面（构建期模板，不在电视端运行）。

用法示例：
  python3 tools/gen_page.py page --out data/pinyin/yunmu.html \
      --title 单韵母 --heading 单韵母 --content-file /tmp/cards.html \
      --extra-head '<link rel="stylesheet" href="../chinese/style.css">'

  python3 tools/gen_page.py game --out data/english/soundgame.html \
      --title 听音选单词 --heading 听音选单词 --tip '听一听，选出你听到的单词' \
      --bank-script bank.js --bank-var window.ENGLISH_BANK

生成后仍需把页面入口加到对应模块首页，并在电视上同步一次资源。
"""
import argparse
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
TPL = os.path.join(ROOT, "templates")


def base_prefix(out_path):
    """输出文件所在目录到 data 根的相对前缀。"""
    rel = os.path.relpath(os.path.dirname(os.path.abspath(out_path)), DATA)
    if rel == ".":
        return ""
    depth = len(rel.split(os.sep))
    return "../" * depth


def render(kind, args):
    path = os.path.join(TPL, kind + ".html")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    # 模板顶部的用法说明不写进产物
    if text.startswith("<!--"):
        end = text.find("-->")
        if end >= 0:
            text = text[end + 3:].lstrip("\n")
    out = args.out if os.path.isabs(args.out) else os.path.join(ROOT, args.out)
    if os.path.commonpath([os.path.abspath(out), DATA]) != DATA:
        sys.exit("输出路径必须位于 data/ 目录下: %s" % out)
    values = {
        "BASE": base_prefix(out),
        "TITLE": args.title or "",
        "HEADING": args.heading or "",
        "EXTRA_HEAD": getattr(args, "extra_head", None) or "",
        "CONTENT": "",
        "SCROLL_HINT": "",
        "EXTRA_SCRIPT": getattr(args, "extra_script", None) or "",
        "TIP": getattr(args, "tip", "") or "",
        "CHEER": getattr(args, "cheer", "") or "太棒了！",
        "BANK_SCRIPT": getattr(args, "bank_script", "") or "bank.js",
        "BANK_VAR": getattr(args, "bank_var", "") or "window.BANK",
    }
    if kind == "page":
        values["CONTENT"] = read_content(args)
        if args.scroll_hint:
            values["SCROLL_HINT"] = (
                '<div class="scroll-hint" data-scroll-container="%s">'
                '<span class="arw">▼</span> 下面还有更多，按 ↓ 查看</div>' % args.scroll_hint
            )
    for key, val in values.items():
        text = text.replace("{{%s}}" % key, val)
    if "{{" in text:
        sys.exit("模板仍有未替换占位符: %s" % [s for s in text.split("{{")[1:]])
    if os.path.exists(out) and not args.force:
        sys.exit("文件已存在（加 --force 覆盖）: %s" % out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    print("生成 %s (BASE=%r)" % (os.path.relpath(out, ROOT), values["BASE"] or "."))


def read_content(args):
    if args.content_file:
        with open(args.content_file, encoding="utf-8") as f:
            return f.read()
    return args.content or ""


def main():
    ap = argparse.ArgumentParser(description="从模板生成 kidsapp 静态页面")
    sub = ap.add_subparsers(dest="kind", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--out", required=True, help="输出路径，相对 kidsapp-server 或绝对")
    common.add_argument("--title", help="页面 <title>")
    common.add_argument("--heading", help="页面大标题")
    common.add_argument("--force", action="store_true", help="覆盖已存在文件")
    p = sub.add_parser("page", parents=[common], help="标准内容页")
    p.add_argument("--extra-head", help="额外 head 内容")
    p.add_argument("--extra-script", help="页尾额外脚本")
    p.add_argument("--content", help="主体 HTML 字符串")
    p.add_argument("--content-file", help="主体 HTML 文件")
    p.add_argument("--scroll-hint", help="可滚动容器选择器，如 .grid2scroll")
    g = sub.add_parser("game", parents=[common], help="通用答题游戏页")
    g.add_argument("--tip", default="听一听，选出正确答案")
    g.add_argument("--cheer", default="太棒了！")
    g.add_argument("--bank-script", default="bank.js", help="题库脚本相对路径")
    g.add_argument("--bank-var", default="window.BANK", help="题库全局变量")
    args = ap.parse_args()
    render(args.kind, args)


if __name__ == "__main__":
    main()
