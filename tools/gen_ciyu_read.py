#!/usr/bin/env python3
"""生成「逐字拼读」音频（edge-tts，Xiaoxiao 音色，与现有 pd_* 一致）。

格式（以「跑步」为例）：
  pǎo，跑。bù，步。跑步。

即：每个字先读拼音（带声调），再读这个字；全部字读完后再读整个词。

用法：
  python3 tools/gen_ciyu_read.py            # 生成全部 5 个词语
  python3 tools/gen_ciyu_read.py cy_paobu   # 只生成指定词语
"""
import asyncio
import os
import subprocess
import sys
import tempfile

import edge_tts

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-10%"
PITCH = "+8Hz"

AUDIO_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "pinyin", "audio")

# 词语 -> 每个字的 (拼音, 汉字)，以及整词
CIYU = {
    "cy_saodi": {
        "chars": [("sǎo", "扫"), ("dì", "地")],
        "word": "扫地",
    },
    "cy_zoulu": {
        "chars": [("zǒu", "走"), ("lù", "路")],
        "word": "走路",
    },
    "cy_paobu": {
        "chars": [("pǎo", "跑"), ("bù", "步")],
        "word": "跑步",
    },
    "cy_baobei": {
        "chars": [("bǎo", "宝"), ("bèi", "贝")],
        "word": "宝贝",
    },
    "cy_zaocao": {
        "chars": [("zǎo", "早"), ("cāo", "操")],
        "word": "早操",
    },
    "cy_souji": {
        "chars": [("sōu", "搜"), ("jí", "集")],
        "word": "搜集",
    },
}


def build_text(cid: str) -> str:
    """拼出朗读文本：每个字「拼音，汉字」，最后整词。"""
    info = CIYU[cid]
    parts = ["%s，%s" % (yin, ch) for yin, ch in info["chars"]]
    parts.append(info["word"])
    return "。".join(parts) + "。"


async def synth(text: str, out_mp3: str):
    c = edge_tts.Communicate(text, VOICE, rate=RATE, pitch=PITCH)
    await c.save(out_mp3)


def to_m4a(src: str, dst: str):
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", src,
         "-ac", "1", "-ar", "22050", "-c:a", "aac", "-b:a", "64k", dst],
        check=True,
    )


def gen(cid: str):
    text = build_text(cid)
    dst = os.path.join(AUDIO_DIR, cid + "_read.m4a")
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tmp = tf.name
    try:
        asyncio.run(synth(text, tmp))
        to_m4a(tmp, dst)
        print("生成", cid + "_read.m4a", "|", text)
    finally:
        os.unlink(tmp)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        gen(sys.argv[1])
    else:
        for cid in CIYU:
            gen(cid)
