#!/usr/bin/env python3
"""生成「学生拼读」音频（edge-tts，Xiaoxiao 音色，与现有 pd_* 一致）。

按小学生拼读的读法：声母读近似汉字并拉长 → 韵母读拼音并拉长 → 读这个字
→ 全部字读完后再读整个词（词也拉长）。

以「早操」为例：
  资资资，ǎǎǎo，早。呲呲呲，āāāo，操。zǎo cāo，zǎo cāo。

用法：
  python3 tools/gen_ciyu_pindu.py            # 生成全部 5 个词语
  python3 tools/gen_ciyu_pindu.py cy_zaocao  # 只生成指定词语
"""
import asyncio
import os
import subprocess
import sys
import tempfile
import time

import edge_tts

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-10%"
PITCH = "+8Hz"

AUDIO_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "pinyin", "audio")

# 声母 -> 近似汉字（小学生拼读时的读法）
SHENGMU_CHAR = {
    "b": "波", "p": "坡", "m": "摸", "f": "佛",
    "d": "得", "t": "特", "n": "讷", "l": "勒",
    "g": "哥", "k": "科", "h": "喝",
    "j": "鸡", "q": "七", "x": "西",
    "zh": "知", "ch": "吃", "sh": "诗", "r": "日",
    "z": "资", "c": "呲", "s": "思",
    "y": "衣", "w": "乌",
}

# 词语 -> 每个字的 (声母, 韵母带声调, 汉字)，以及整词拼音
#
# 注意：韵母一律直接写「带声调的拼音字母」（如 ǎo / ì / ǒu），
# 不要再用「袄 / 意 / 藕」这类汉字近似音——汉字自带声调，
# TTS 读汉字时用的是汉字本身的调，会和要教的拼音声调串掉。
CIYU = {
    "cy_saodi": {
        "chars": [("s", "ǎo", "扫"), ("d", "ì", "地")],
        "pinyin": "sǎo dì",
    },
    "cy_zoulu": {
        "chars": [("z", "ǒu", "走"), ("l", "ù", "路")],
        "pinyin": "zǒu lù",
    },
    "cy_paobu": {
        "chars": [("p", "ǎo", "跑"), ("b", "ù", "步")],
        "pinyin": "pǎo bù",
    },
    "cy_baobei": {
        "chars": [("b", "ǎo", "宝"), ("b", "èi", "贝")],
        "pinyin": "bǎo bèi",
    },
    "cy_zaocao": {
        "chars": [("z", "ǎo", "早"), ("c", "āo", "操")],
        "pinyin": "zǎo cāo",
    },
    "cy_souji": {
        "chars": [("s", "ōu", "搜"), ("j", "í", "集")],
        "pinyin": "sōu jí",
    },
}


def build_text(cid: str) -> str:
    """拼出朗读文本：声母拉长，韵母拉长，读字；最后整词读两遍。"""
    info = CIYU[cid]
    if "text" in info:
        return info["text"]
    parts = []
    for sm, ym, ch in info["chars"]:
        sm_char = SHENGMU_CHAR[sm]
        parts.append("%s%s%s，%s%s%s，%s" % (
            sm_char, sm_char, sm_char,      # 声母近似音，重复 3 次拉长
            ym[0], ym[0], ym,               # 韵母，重复拉长
            ch,                             # 这个字
        ))
    parts.append("%s，%s" % (info["pinyin"], info["pinyin"]))  # 整词读两遍
    return "。".join(parts) + "。"


async def synth(text: str, out_mp3: str, tries: int = 5):
    for k in range(tries):
        try:
            c = edge_tts.Communicate(text, VOICE, rate=RATE, pitch=PITCH)
            await c.save(out_mp3)
            return True
        except Exception as e:
            print("  重试 %d/%d: %s" % (k + 1, tries, type(e).__name__))
            time.sleep(2)
    return False


def to_m4a(src: str, dst: str):
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", src,
         "-ac", "1", "-ar", "22050", "-c:a", "aac", "-b:a", "64k", dst],
        check=True,
    )


def gen(cid: str):
    text = build_text(cid)
    dst = os.path.join(AUDIO_DIR, cid + "_pindu.m4a")
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tmp = tf.name
    try:
        if not asyncio.run(synth(text, tmp)):
            print("失败", cid)
            return
        to_m4a(tmp, dst)
        print("生成", cid + "_pindu.m4a", "|", text)
    finally:
        os.unlink(tmp)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        gen(sys.argv[1])
    else:
        for cid in CIYU:
            gen(cid)
