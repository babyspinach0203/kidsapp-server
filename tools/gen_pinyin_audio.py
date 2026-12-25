#!/usr/bin/env python3
"""生成拼音拼读音频（edge-tts，Xiaoxiao 音色，与现有 pd_* 一致）。

用法：
  python3 tools/gen_pinyin_audio.py pd        # 生成缺失的 7 个音节拼读音频
  python3 tools/gen_pinyin_audio.py ciyu      # 生成 5 个词语的拼读版音频
"""
import asyncio
import os
import subprocess
import sys
import tempfile

import edge_tts

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-10%"      # 放慢 10%，与现有音频一致
PITCH = "+8Hz"     # 音调 +8Hz

AUDIO_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "pinyin", "audio")

# 缺失的音节拼读：id -> 朗读文本（拼音，带声调）
MISSING_SYLLABLES = {
    "pd_di4": "dì",
    "pd_lu4": "lù",
    "pd_pao3": "pǎo",
    "pd_bu4": "bù",
    "pd_bao3": "bǎo",
    "pd_bei4": "bèi",
    "pd_zao3": "zǎo",
}

# 词语拼读版：目标文件 -> 依次拼接的源文件
CIYU_PINDU = {
    "cy_saodi_pd": ["pd_sao3.m4a", "pd_di4.m4a", "cy_saodi.m4a"],
    "cy_zoulu_pd": ["pd_zou3.m4a", "pd_lu4.m4a", "cy_zoulu.m4a"],
    "cy_paobu_pd": ["pd_pao3.m4a", "pd_bu4.m4a", "cy_paobu.m4a"],
    "cy_baobei_pd": ["pd_bao3.m4a", "pd_bei4.m4a", "cy_baobei.m4a"],
    "cy_zaocao_pd": ["pd_zao3.m4a", "pd_cao1.m4a", "cy_zaocao.m4a"],
}


async def synth(text: str, out_mp3: str):
    c = edge_tts.Communicate(text, VOICE, rate=RATE, pitch=PITCH)
    await c.save(out_mp3)


def to_m4a(src: str, dst: str):
    """转成与现有音频一致的格式：22050Hz 单声道 AAC。"""
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", src,
         "-ac", "1", "-ar", "22050", "-c:a", "aac", "-b:a", "64k", dst],
        check=True,
    )


def gen_pd():
    for pid, text in MISSING_SYLLABLES.items():
        dst = os.path.join(AUDIO_DIR, pid + ".m4a")
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
            tmp = tf.name
        try:
            asyncio.run(synth(text, tmp))
            to_m4a(tmp, dst)
            print("生成", pid, "->", dst)
        finally:
            os.unlink(tmp)


def gen_ciyu():
    for dst_id, parts in CIYU_PINDU.items():
        dst = os.path.join(AUDIO_DIR, dst_id + ".m4a")
        inputs = []
        for p in parts:
            inputs += ["-i", os.path.join(AUDIO_DIR, p)]
        # 简单拼接（concat filter）
        n = len(parts)
        filt = "".join("[%d:a]" % i for i in range(n)) + "concat=n=%d:v=0:a=1[out]" % n
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error"] + inputs +
            ["-filter_complex", filt, "-map", "[out]",
             "-ac", "1", "-ar", "22050", "-c:a", "aac", "-b:a", "64k", dst],
            check=True,
        )
        print("拼接", dst_id, "<-", " + ".join(parts))


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "pd"
    if what == "pd":
        gen_pd()
    elif what == "ciyu":
        gen_ciyu()
    else:
        print("用法: gen_pinyin_audio.py [pd|ciyu]")
