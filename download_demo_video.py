#!/usr/bin/env python3
"""
download_demo_video.py
从哔哩哔哩下载原视频 BV1PgmUzmECm (《GPT 6.3看玩机器回马喷Niko》，前 47 秒名场面)，
精准裁剪出上半屏 4:3 主播真实摄像头画面（剥离下半屏旧面板以避免双层仪表盘重叠，保留完整原声），
输出为体积轻量、支持手机秒开的 H.264 + AAC 流式文件 demo.mp4。
"""

import argparse
import gzip
import hashlib
import http.cookiejar
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from functools import reduce

BVID = "BV1PgmUzmECm"
CLIP_DURATION_SEC = 47.0

MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
    33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
    61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62,
    11, 36, 20, 34, 44, 52,
]

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def get_mixin_key(orig: str) -> str:
    return reduce(lambda s, i: s + orig[i], MIXIN_KEY_ENC_TAB, "")[:32]


def enc_wbi(params: dict, img_key: str, sub_key: str) -> dict:
    mixin_key = get_mixin_key(img_key + sub_key)
    signed = dict(params)
    signed["wts"] = int(time.time())
    signed = dict(sorted(signed.items()))
    filtered = {
        k: "".join(ch for ch in str(v) if ch not in "!'()*")
        for k, v in signed.items()
    }
    query = urllib.parse.urlencode(filtered)
    signed["w_rid"] = hashlib.md5((query + mixin_key).encode("utf-8")).hexdigest()
    return signed


def set_bili_cookie(cj, name, value):
    cookie = http.cookiejar.Cookie(
        version=0, name=name, value=str(value), port=None, port_specified=False,
        domain=".bilibili.com", domain_specified=True, domain_initial_dot=True,
        path="/", path_specified=True, secure=True, expires=None, discard=True,
        comment=None, comment_url=None, rest={}, rfc2109=False
    )
    cj.set_cookie(cookie)


def build_opener():
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    return opener, cj


def http_get_json(opener, url, referer="https://www.bilibili.com/"):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": referer,
            "Accept": "application/json, text/plain, */*",
        },
    )
    with opener.open(req, timeout=25) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def download_stream(opener, url, dest_path, referer):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": referer,
            "Origin": "https://www.bilibili.com",
        },
    )
    with opener.open(req, timeout=60) as resp, open(dest_path, "wb") as out:
        while True:
            chunk = resp.read(256 * 1024)
            if not chunk:
                break
            out.write(chunk)
    return os.path.exists(dest_path) and os.path.getsize(dest_path) > 50_000


def fetch_via_bilibili_api(bvid: str, work_dir: str, ffmpeg_bin: str):
    referer = f"https://www.bilibili.com/video/{bvid}/"
    opener, cj = build_opener()
    set_bili_cookie(cj, "b_nut", int(time.time()))
    set_bili_cookie(cj, "CURRENT_FNVAL", "4048")

    try:
        warm_req = urllib.request.Request(referer, headers={"User-Agent": UA})
        opener.open(warm_req, timeout=15).read(4096)
    except Exception as exc:
        print(f"  [提示] 预热视频页跳过: {exc}")

    try:
        spi = http_get_json(opener, "https://api.bilibili.com/x/frontend/finger/spi", referer)
        if spi.get("code") == 0 and spi.get("data"):
            if spi["data"].get("b_3"):
                set_bili_cookie(cj, "buvid3", spi["data"]["b_3"])
            if spi["data"].get("b_4"):
                set_bili_cookie(cj, "buvid4", spi["data"]["b_4"])
    except Exception as exc:
        print(f"  [提示] finger/spi 获取跳过: {exc}")

    view = http_get_json(opener, f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}", referer)
    if view.get("code") != 0 or not view.get("data"):
        raise RuntimeError(f"view 接口返回异常: {view.get('code')} {view.get('message')}")

    vdata = view["data"]
    aid = vdata["aid"]
    cid = vdata["cid"]
    print(f"  [信息] 解析成功: bvid={bvid}, aid={aid}, cid={cid}, title={vdata.get('title')}")

    nav = http_get_json(opener, "https://api.bilibili.com/x/web-interface/nav", referer)
    wbi_img = (nav.get("data") or {}).get("wbi_img") or {}
    img_key = wbi_img.get("img_url", "").rsplit("/", 1)[-1].split(".")[0]
    sub_key = wbi_img.get("sub_url", "").rsplit("/", 1)[-1].split(".")[0]

    raw_mp4 = os.path.join(work_dir, "raw_bili.mp4")

    attempts = []
    if img_key and sub_key:
        for qn in (64, 32, 16):
            p = enc_wbi(
                {"bvid": bvid, "avid": aid, "cid": cid, "qn": qn, "fnval": 1, "platform": "html5", "high_quality": 1},
                img_key, sub_key
            )
            attempts.append("https://api.bilibili.com/x/player/wbi/playurl?" + urllib.parse.urlencode(p))
        p_dash = enc_wbi({"bvid": bvid, "avid": aid, "cid": cid, "qn": 32, "fnval": 16, "fourk": 0}, img_key, sub_key)
        attempts.append("https://api.bilibili.com/x/player/wbi/playurl?" + urllib.parse.urlencode(p_dash))

    for qn in (64, 32, 16):
        attempts.append(
            f"https://api.bilibili.com/x/player/playurl?avid={aid}&bvid={bvid}&cid={cid}&qn={qn}&fnval=1&platform=html5&high_quality=1"
        )

    for api_url in attempts:
        try:
            play = http_get_json(opener, api_url, referer)
            pdata = play.get("data") or {}
            if play.get("code") == 0 and pdata.get("durl"):
                durls = [pdata["durl"][0]["url"]] + (pdata["durl"][0].get("backup_url") or [])
                for media_url in durls:
                    try:
                        print("  [下载] 获取到单文件 MP4 直链，正在拉取...")
                        if download_stream(opener, media_url, raw_mp4, referer):
                            return raw_mp4
                    except Exception as dl_err:
                        print(f"  [备用CDN] 切换节点: {dl_err}")
            if play.get("code") == 0 and pdata.get("dash") and ffmpeg_bin:
                dash = pdata["dash"]
                v_item = dash["video"][0]
                a_item = dash["audio"][0]
                v_urls = [v_item.get("baseUrl") or v_item.get("base_url")] + (v_item.get("backupUrl") or v_item.get("backup_url") or [])
                a_urls = [a_item.get("baseUrl") or a_item.get("base_url")] + (a_item.get("backupUrl") or a_item.get("backup_url") or [])
                v_tmp = os.path.join(work_dir, "v_dash.m4s")
                a_tmp = os.path.join(work_dir, "a_dash.m4s")
                print("  [下载] 获取到 DASH 音视频流，正在下载合并...")
                v_ok = any(download_stream(opener, u, v_tmp, referer) for u in v_urls if u)
                a_ok = any(download_stream(opener, u, a_tmp, referer) for u in a_urls if u)
                if v_ok and a_ok:
                    subprocess.run(
                        [ffmpeg_bin, "-y", "-i", v_tmp, "-i", a_tmp, "-c", "copy", raw_mp4],
                        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
                    )
                    if os.path.exists(raw_mp4) and os.path.getsize(raw_mp4) > 50_000:
                        return raw_mp4
        except Exception as exc:
            print(f"  [重试] 流接口尝试未成功: {exc}")

    return None


def fetch_via_ytdlp(bvid: str, work_dir: str):
    ytdlp_bin = shutil.which("yt-dlp")
    if not ytdlp_bin:
        return None
    raw_mp4 = os.path.join(work_dir, "raw_ytdlp.mp4")
    url = f"https://www.bilibili.com/video/{bvid}"
    print("  [回退] 正在使用 yt-dlp 下载原视频...")
    cmd = [
        ytdlp_bin,
        "--no-playlist",
        "--add-header", "Referer:https://www.bilibili.com/",
        "--user-agent", UA,
        "-f", "bv*[height<=720]+ba/b[height<=720]/b",
        "--merge-output-format", "mp4",
        "-o", raw_mp4,
        url,
    ]
    res = subprocess.run(cmd)
    if res.returncode == 0 and os.path.exists(raw_mp4) and os.path.getsize(raw_mp4) > 50_000:
        return raw_mp4
    return None


def probe_dimensions(ffprobe_bin: str, video_path: str):
    cmd = [
        ffprobe_bin, "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height",
        "-of", "json",
        video_path,
    ]
    out = subprocess.check_output(cmd).decode("utf-8")
    streams = json.loads(out).get("streams") or []
    return int(streams[0]["width"]), int(streams[0]["height"])


def detect_top_webcam_crop(ffmpeg_bin: str, ffprobe_bin: str, raw_mp4: str):
    vw, vh = probe_dimensions(ffprobe_bin, raw_mp4)
    print(f"  [探测] 原视频分辨率: {vw}x{vh}")

    y_skip = (int(vh * 0.20) // 2) * 2
    h_rem = ((vh - y_skip) // 2) * 2
    cmd = [
        ffmpeg_bin, "-ss", "39.8", "-t", "3.5",
        "-i", raw_mp4,
        "-vf", f"crop={vw}:{h_rem}:0:{y_skip},cropdetect=16:2:0",
        "-an", "-f", "null", "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    matches = re.findall(r"crop=(\d+):(\d+):(\d+):(\d+)", proc.stderr or "")

    if matches:
        cw, ch, cx, cy_rel = map(int, matches[-1])
        cy = y_skip + cy_rel
        print(f"  [探测] 40s 处下半屏仪表盘顶边检测结果: w={cw}, x={cx}, y_dash={cy}")
        if cw >= int(vw * 0.22) and int(vh * 0.35) <= cy <= int(vh * 0.58):
            top_w = (cw // 2) * 2
            top_h = (cy // 2) * 2
            print(f"  [裁剪] 锁定上半屏主播真实画面框: w={top_w}, h={top_h}, x={cx}, y=0")
            return f"crop={top_w}:{top_h}:{cx}:0"

    if vw <= vh:
        top_w = (vw // 2) * 2
        top_h = (int(vh * 0.422) // 2) * 2
        cx = 0
    else:
        panel_w = min(vw, int(vh * 9 / 16))
        top_w = (panel_w // 2) * 2
        top_h = (int(vh * 0.422) // 2) * 2
        cx = max(0, (vw - top_w) // 2)
    print(f"  [裁剪] 使用 9:16 顶屏 4:3 标准框: w={top_w}, h={top_h}, x={cx}, y=0")
    return f"crop={top_w}:{top_h}:{cx}:0"


def build_demo_mp4(dest_mp4: str, bvid: str = BVID):
    if os.path.exists(dest_mp4) and os.path.getsize(dest_mp4) > 200_000:
        print(f"  [已就绪] {dest_mp4} ({os.path.getsize(dest_mp4) // 1024} KB)")
        return True

    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    os.makedirs(os.path.dirname(os.path.abspath(dest_mp4)), exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="bili_demo_") as tmp_dir:
        raw_mp4 = None
        try:
            raw_mp4 = fetch_via_bilibili_api(bvid, tmp_dir, ffmpeg_bin)
        except Exception as exc:
            print(f"  [提示] API 直连下载异常: {exc}")

        if not raw_mp4:
            raw_mp4 = fetch_via_ytdlp(bvid, tmp_dir)

        if not raw_mp4:
            print("  [失败] 未能从 Bilibili 下载原视频。")
            return False

        if ffmpeg_bin and ffprobe_bin:
            crop_filter = detect_top_webcam_crop(ffmpeg_bin, ffprobe_bin, raw_mp4)
            vf = f"{crop_filter},scale='min(540,iw)':-2"
            out_tmp = dest_mp4 + ".tmp.mp4"
            cmd = [
                ffmpeg_bin, "-y",
                "-ss", "0", "-t", str(CLIP_DURATION_SEC),
                "-i", raw_mp4,
                "-vf", vf,
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "24",
                "-c:a", "aac", "-b:a", "96k", "-ac", "2",
                "-movflags", "+faststart",
                out_tmp,
            ]
            print("  [转码] 正在裁剪前 47s 主播原画并优化移动端流式加载...")
            subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            os.replace(out_tmp, dest_mp4)
        else:
            print("  [提示] 未检测到本地 ffmpeg，直接保存完整原视频 MP4。")
            shutil.copyfile(raw_mp4, dest_mp4)

    size_kb = os.path.getsize(dest_mp4) // 1024
    print(f"=== 47s 原视频准备完成: {dest_mp4} ({size_kb} KB) ===")
    return True


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    default_out = os.path.join(base_dir, "public", "demo.mp4")

    parser = argparse.ArgumentParser(description="下载并裁剪 Bilibili 47s 红温名场面原片")
    parser.add_argument("-o", "--output", default=default_out, help="输出 MP4 路径")
    parser.add_argument("--bvid", default=BVID, help="Bilibili BV 号")
    args = parser.parse_args()

    ok = build_demo_mp4(args.output, args.bvid)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
