#!/usr/bin/env python3
"""生成「拼读描述」音频（edge-tts，Xiaoxiao 音色，与现有 pd_* 一致）。

格式（以「跑步」为例）：
  跑：声母 p，韵母 ǎo，p—ǎo→pǎo
  步：声母 b，韵母 ù，b—ù→bù
  词语：跑步（pǎo bù）

用法：
  python3 tools/gen_pindu_desc.py            # 生成全部 5 个词语
  python3 tools/gen_pindu_desc.py cy_paobu   # 只生成指定词语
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

# 词语 -> 每个字的 (声母, 韵母, 音节)，以及整词拼音
CIYU = {
    "cy_saodi": {
        "chars": [("s", "ǎo", "sǎo"), ("d", "ì", "dì")],
        "word": "扫地", "pinyin": "sǎo dì",
    },
    "cy_zoulu": {
        "chars": [("z", "ǒu", "zǒu"), ("l", "ù", "lù")],
        "word": "走路", "pinyin": "zǒu lù",
    },
    "cy_paobu": {
        "chars": [("p", "ǎo", "pǎo"), ("b", "ù", "bù")],
        "word": "跑步", "pinyin": "pǎo bù",
    },
    "cy_baobei": {
        "chars": [("b", "ǎo", "bǎo"), ("b", "èi", "bèi")],
        "word": "宝贝", "pinyin": "bǎo bèi",
    },
    "cy_zaocao": {
        "chars": [("z", "ǎo", "zǎo"), ("c", "āo", "cāo")],
        "word": "早操", "pinyin": "zǎo cāo",
    },
    "cy_souji": {
        "chars": [("s", "ōu", "sōu"), ("j", "í", "jí")],
        "word": "搜集", "pinyin": "sōu jí",
    },
}


def build_text(cid: str) -> str:
    """拼出朗读文本：每个字一段描述，最后是词语连读。"""
    info = CIYU[cid]
    parts = []
    for sm, ym, yin in info["chars"]:
        parts.append("声母%s，韵母%s，%s—%s→%s" % (sm, ym, sm, ym, yin))
    parts.append("词语：%s，%s" % (info["word"], info["pinyin"]))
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
    dst = os.path.join(AUDIO_DIR, cid + "_desc.m4a")
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tmp = tf.name
    try:
        asyncio.run(synth(text, tmp))
        to_m4a(tmp, dst)
        print("生成", cid + "_desc.m4a", "|", text)
    finally:
        os.unlink(tmp)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        gen(sys.argv[1])
    else:
        for cid in CIYU:
            gen(cid)
