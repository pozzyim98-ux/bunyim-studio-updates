import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
try:
    import av
    _orig_av_open = av.open
    def _safe_av_open(*args, **kwargs):
        kwargs.pop("metadata_errors", None)
        return _orig_av_open(*args, **kwargs)
    av.open = _safe_av_open
except ImportError:
    pass

CJK_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
# Strip only pure non-speech SFX/cue-index tags; NEVER delete spoken words inside (...)!
NON_SPEECH_TAG_RE = re.compile(
    r"^\s*\[\s*\d+\s*\]\s*|\[(?:music|sfx|sound|applause|laughter|sigh|groan|pant|cough|silence|ភ្លេង|សំឡេង)[^\]]*\]|\((?:music|sfx|sound|applause|laughter|sigh|groan|pant|cough|silence|ភ្លេង|សំឡេង)[^)]*\)",
    re.IGNORECASE,
)
BRACKET_CHARS_RE = re.compile(r"[\[\]()（）【】]")
PUNCT_CLEAN_RE = re.compile(r"[។៖ៗ!?\.,;:\"'\u00ab\u00bb\u3002\uff0c\uff01\uff1f\u2026\-\u2014\u266a\u266b]+")


def clean_tts_text(text: str, strip_punct: bool = False) -> str:
    cleaned = NON_SPEECH_TAG_RE.sub(" ", text)
    # Keep all words inside parentheses/brackets so no translated words are ever dropped
    cleaned = BRACKET_CHARS_RE.sub(" ", cleaned)
    cleaned = cleaned.replace("♪", " ").replace("♫", " ")
    if strip_punct:
        cleaned = PUNCT_CLEAN_RE.sub(" ", cleaned)
    return " ".join(cleaned.split()).strip()


def analyze_cues_with_audio(
    wav_path: str,
    cues: list[dict],
    detect_speakers: bool = True,
    lip_sync_align: bool = True,
    default_voice: str = "km-KH-PisethNeural",
) -> list[dict]:
    import wave
    import numpy as np

    if not cues or not os.path.exists(wav_path):
        return cues

    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        total_samples = wf.getnframes()
        if total_samples == 0:
            return cues

        male_f0s: list[float] = []
        female_f0s: list[float] = []
        analyzed: list[tuple[dict, float, str]] = []

        min_lag = max(1, int(sr / 340))
        max_lag = max(min_lag + 1, int(sr / 75))
        frame_len = int(0.04 * sr)
        hop = int(0.015 * sr)
        env_win = int(0.02 * sr)

        for cue in cues:
            s_sec = max(0.0, float(cue.get("startSec", 0.0)))
            e_sec = max(s_sec + 0.25, float(cue.get("endSec", s_sec + 1.0)))

            pad = int(0.12 * sr)
            s_idx = max(0, int(s_sec * sr) - pad)
            e_idx = min(total_samples, int(e_sec * sr) + pad)
            count = max(0, e_idx - s_idx)
            if count < frame_len:
                analyzed.append((cue, 0.0, "Male"))
                continue

            wf.setpos(s_idx)
            seg = (
                np.frombuffer(wf.readframes(count), dtype=np.int16).astype(np.float32)
                / 32768.0
            )

            # Isolate vocal fundamental band [80Hz..450Hz] for cleaner pitch & onset detection
            freqs = np.fft.rfftfreq(len(seg), d=1.0 / sr)
            spec = np.fft.rfft(seg)
            spec[(freqs < 80.0) | (freqs > 450.0)] = 0.0
            vocal = np.fft.irfft(spec, n=len(seg)).astype(np.float32)

            # Snap start/end to exact vocal onset & offset (mouth movement alignment)
            if lip_sync_align and len(vocal) > env_win * 3:
                step = max(1, env_win // 2)
                rms_vals = []
                positions = []
                for pos in range(0, len(vocal) - env_win, step):
                    rms_vals.append(float(np.sqrt(np.mean(vocal[pos : pos + env_win] ** 2))))
                    positions.append(pos)
                if rms_vals:
                    peak_rms = max(rms_vals)
                    src_txt = str(cue.get("sourceText", "")).strip()
                    expected_max = max(3.5, len(src_txt) * 0.45)
                    thresh_ratio = 0.25 if (e_sec - s_sec) > expected_max else 0.18
                    thresh = max(0.01, peak_rms * thresh_ratio)
                    active = [idx for idx, val in enumerate(rms_vals) if val >= thresh]
                    if active:
                        # Group consecutive active frames (merge small <=0.45s pauses) so intro BGM doesn't stretch startSec
                        max_gap_steps = max(2, int(0.45 * sr / step))
                        clusters: list[tuple[int, int, float]] = []
                        c_start = active[0]
                        c_end = active[0]
                        c_energy = rms_vals[active[0]]
                        for a_idx in active[1:]:
                            if a_idx - c_end <= max_gap_steps:
                                c_end = a_idx
                                c_energy += rms_vals[a_idx]
                            else:
                                clusters.append((c_start, c_end, c_energy))
                                c_start = a_idx
                                c_end = a_idx
                                c_energy = rms_vals[a_idx]
                        clusters.append((c_start, c_end, c_energy))
                        if (e_sec - s_sec) > expected_max and len(clusters) > 1:
                            best_cluster = max(clusters, key=lambda c: c[2])
                            use_start_idx, use_end_idx = best_cluster[0], best_cluster[1]
                        else:
                            use_start_idx, use_end_idx = active[0], active[-1]

                        new_start = max(0.0, ((s_idx + positions[use_start_idx]) / sr) - 0.035)
                        new_end = ((s_idx + positions[use_end_idx] + env_win) / sr) + 0.09
                        if new_end - new_start >= 0.40:
                            cue["startSec"] = round(max(0.0, new_start), 3)
                            cue["endSec"] = round(max(new_start + 0.40, new_end), 3)

            # Estimate fundamental frequency F0 cleanly on <=10 sampled voiced frames (20x faster for 2000+ cues)
            f0s: list[float] = []
            seg_rms_peak = float(np.max(np.abs(vocal))) if len(vocal) else 0.0
            energy_floor = max(0.01, seg_rms_peak * 0.18)
            usable = max(1, len(vocal) - frame_len)
            fast_hop = max(hop, usable // 10)
            for pos in range(0, usable, fast_hop):
                fr = vocal[pos : pos + frame_len]
                if float(np.sqrt(np.mean(fr * fr))) < energy_floor:
                    continue
                fr = fr - float(np.mean(fr))
                ac = np.correlate(fr, fr, mode="full")[frame_len - 1 :]
                if ac[0] <= 0:
                    continue
                band = ac[min_lag:max_lag]
                if len(band) == 0:
                    continue
                pk = int(np.argmax(band))
                if band[pk] / ac[0] > 0.42:
                    f0s.append(sr / (min_lag + pk))

            med_f0 = float(np.median(f0s)) if f0s else 0.0
            gender = "Female" if med_f0 >= 170.0 else "Male"
            if med_f0 > 0:
                if gender == "Female":
                    female_f0s.append(med_f0)
                else:
                    male_f0s.append(med_f0)
            analyzed.append((cue, med_f0, gender))

    if not detect_speakers:
        return cues

    male_split = float(np.median(male_f0s)) if len(male_f0s) >= 2 else 130.0
    female_split = float(np.median(female_f0s)) if len(female_f0s) >= 2 else 225.0

    for cue, f0, gender in analyzed:
        if f0 <= 0:
            cue["voice"] = cue.get("voice") or default_voice
            cue["detectedGender"] = "Female" if "Sreymom" in cue["voice"] else "Male"
            cue["speakerLabel"] = "ស្រី ១" if cue["detectedGender"] == "Female" else "ប្រុស ១"
            continue

        cue["detectedPitchHz"] = round(f0, 1)
        cue["detectedGender"] = gender
        if gender == "Female":
            cue["voice"] = "km-KH-SreymomNeural"
            if len(female_f0s) >= 3 and f0 < female_split - 12:
                cue["speakerLabel"] = "ស្រី ២"
                cue["pitch"] = -4
            else:
                cue["speakerLabel"] = "ស្រី ១"
                cue["pitch"] = 2 if len(female_f0s) >= 3 and f0 > female_split + 12 else 0
        else:
            cue["voice"] = "km-KH-PisethNeural"
            if len(male_f0s) >= 3 and f0 < male_split - 10:
                cue["speakerLabel"] = "ប្រុស ១"
                cue["pitch"] = -5
            elif len(male_f0s) >= 3 and f0 > male_split + 10:
                cue["speakerLabel"] = "ប្រុស ២"
                cue["pitch"] = 4
            else:
                cue["speakerLabel"] = "ប្រុស ១"
                cue["pitch"] = 0

    return cues


HALLUCINATION_PHRASES = (
    "请不吝点赞",
    "点赞订阅",
    "订阅频道",
    "谢谢大家观看",
    "感谢收看",
    "字幕由",
    "Amara.org",
    "Sous-titres",
)


def split_text_fast(start: float, end: float, text: str) -> list[tuple[float, float, str]]:
    clean = text.strip()
    if not clean:
        return []
    dur = max(0.35, end - start)
    # Keep cohesive sentences intact; only split multi-sentence blocks when duration is genuinely long
    if dur <= 4.6 or len(clean) <= 22:
        return [(start, end, clean)]

    # Split cleanly at sentence-ending punctuation proportional to character count
    raw_parts = [p.strip() for p in re.split(r"(?<=[。！？!?])\s*", clean) if p.strip()]
    if len(raw_parts) <= 1:
        return [(start, end, clean)]

    total_chars = max(1, sum(len(p) for p in raw_parts))
    pieces: list[tuple[float, float, str]] = []
    cur_t = start
    for idx, p in enumerate(raw_parts):
        frac = len(p) / total_chars
        next_t = end if idx == len(raw_parts) - 1 else min(end, cur_t + dur * frac)
        if (next_t - cur_t < 0.65 or len(p) < 6) and pieces:
            prev_s, _, prev_txt = pieces[-1]
            pieces[-1] = (prev_s, next_t, f"{prev_txt} {p}".strip())
        else:
            pieces.append((cur_t, max(cur_t + 0.45, next_t), p))
        cur_t = next_t
    return pieces


def _emit_progress(pct: int, msg: str) -> None:
    try:
        sys.stderr.write(f"PROGRESS:{max(0, min(99, int(pct)))}|{msg}\n")
        sys.stderr.flush()
    except Exception:
        pass


def _fmt_mmss(sec: float) -> str:
    s = max(0, int(sec))
    m, rem = divmod(s, 60)
    return f"{m}:{rem:02d}"


def cmd_transcribe(args: argparse.Namespace) -> None:
    from faster_whisper import WhisperModel

    device = "cpu"
    compute_type = "int8"
    try:
        import torch

        if torch.cuda.is_available():
            device = "cuda"
            compute_type = "float16"
    except Exception:
        pass

    # Cap CPU threads cleanly at 8 so 8GB RAM systems never thrash or swap during long movies
    cpu_threads = max(2, min(8, os.cpu_count() or 4))
    _emit_progress(12, f"កំពុងបើក AI Whisper ({args.model}) តែម្ដងគត់...")
    model = WhisperModel(
        args.model,
        device=device,
        compute_type=compute_type,
        cpu_threads=cpu_threads,
        num_workers=1,
    )
    language = None if args.language == "auto" else args.language

    if getattr(args, "manifest", None):
        manifest_items = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    else:
        manifest_items = [{"audio": args.audio, "offsetSec": 0.0, "durationSec": float(getattr(args, "total_duration", 0.0) or 0.0)}]

    total_movie_sec = float(getattr(args, "total_duration", 0.0) or 0.0)
    if total_movie_sec <= 0:
        total_movie_sec = sum(float(it.get("durationSec") or 0.0) for it in manifest_items)

    all_cues: list[dict] = []
    detected_lang = args.language
    cue_num = 0
    total_parts = len(manifest_items)
    ckpt_dir_str = str(getattr(args, "checkpoint_dir", "") or "").strip()
    ckpt_root = Path(ckpt_dir_str) if ckpt_dir_str else None
    if ckpt_root:
        ckpt_root.mkdir(parents=True, exist_ok=True)

    for part_idx, item in enumerate(manifest_items):
        wav_path = item["audio"]
        offset_sec = float(item.get("offsetSec") or 0.0)
        part_dur = float(item.get("durationSec") or 0.0)
        part_label = f" (ភាគ {part_idx + 1}/{total_parts})" if total_parts > 1 else ""
        ckpt_file = (ckpt_root / f"part_{part_idx:04d}.json") if ckpt_root else None

        if ckpt_file and ckpt_file.exists():
            try:
                cached = json.loads(ckpt_file.read_text(encoding="utf-8"))
                cached_cues = cached.get("cues")
                if isinstance(cached_cues, list):
                    if part_idx == 0 and cached.get("detectedLanguage"):
                        detected_lang = cached["detectedLanguage"]
                    for c in cached_cues:
                        cue_num += 1
                        c["index"] = cue_num
                        c["id"] = f"cue-{cue_num}"
                        all_cues.append(c)
                    pct = (
                        15 + int(min(1.0, (offset_sec + part_dur) / max(1.0, total_movie_sec)) * 78)
                        if total_movie_sec > 0
                        else 15 + int(((part_idx + 1) / max(1, total_parts)) * 78)
                    )
                    _emit_progress(
                        pct,
                        f"បន្តពី Checkpoint{part_label} • រួចរាល់ {cue_num} ជួរ...",
                    )
                    if getattr(args, "manifest", None):
                        try:
                            Path(wav_path).unlink(missing_ok=True)
                        except Exception:
                            pass
                    continue
            except Exception:
                pass

        _emit_progress(
            14 + int((offset_sec / max(1.0, total_movie_sec)) * 78) if total_movie_sec > 0 else 15,
            f"កំពុងស្ដាប់ និងស្រង់អក្សរ ({args.model}){part_label}...",
        )

        # Permissive Silero VAD + anti-repetition penalties skip silence & prevent repeated loops
        segments, info = model.transcribe(
            wav_path,
            language=language,
            beam_size=1,
            best_of=1,
            condition_on_previous_text=False,
            repetition_penalty=1.18,
            no_repeat_ngram_size=3,
            hallucination_silence_threshold=1.5,
            word_timestamps=False,
            vad_filter=True,
            vad_parameters={
                "threshold": 0.22,
                "min_silence_duration_ms": 650,
                "speech_pad_ms": 220,
            },
            no_speech_threshold=0.92,
            log_prob_threshold=-2.2,
            compression_ratio_threshold=2.4,
        )
        if part_idx == 0:
            detected_lang = getattr(info, "language", args.language)

        part_cues: list[dict] = []
        last_prog_ts = -10.0
        prev_seg_norm = ""
        for seg in segments:
            raw_txt = dedup_repeated_text(seg.text.strip())
            if not raw_txt:
                continue
            if any(spam in raw_txt for spam in HALLUCINATION_PHRASES):
                continue
            norm_seg = re.sub(r"[\s។,!?.\-]+", "", raw_txt).lower()
            if norm_seg and norm_seg == prev_seg_norm and (float(seg.end) - float(seg.start)) < 4.5:
                continue
            prev_seg_norm = norm_seg
            if float(getattr(seg, "no_speech_prob", 0.0)) > 0.85 and float(getattr(seg, "avg_logprob", 0.0)) < -1.0:
                continue

            for p_start, p_end, p_text in split_text_fast(float(seg.start), float(seg.end), raw_txt):
                clean_p = dedup_repeated_text(p_text.strip())
                if not clean_p or any(spam in clean_p for spam in HALLUCINATION_PHRASES):
                    continue
                cue_num += 1
                part_cues.append(
                    {
                        "id": f"cue-{cue_num}",
                        "index": cue_num,
                        "startSec": round(float(p_start), 3),
                        "endSec": round(max(float(p_start) + 0.35, float(p_end)), 3),
                        "sourceText": clean_p,
                    }
                )

            cur_abs_sec = offset_sec + float(seg.end)
            if cur_abs_sec - last_prog_ts >= 18.0:
                last_prog_ts = cur_abs_sec
                denom = max(1.0, total_movie_sec if total_movie_sec > 0 else max(part_dur, float(seg.end) + 1.0))
                pct = 15 + int(min(1.0, cur_abs_sec / denom) * 78)
                time_hint = (
                    f"{_fmt_mmss(cur_abs_sec)} / {_fmt_mmss(total_movie_sec)}"
                    if total_movie_sec > 0
                    else _fmt_mmss(cur_abs_sec)
                )
                _emit_progress(
                    pct,
                    f"ស្រង់អក្សរ {time_hint}{part_label} • បាន {cue_num} ជួរ...",
                )

        part_cues = analyze_cues_with_audio(
            wav_path,
            part_cues,
            detect_speakers=args.detect_speakers,
            lip_sync_align=args.lip_sync_align,
            default_voice=args.default_voice,
        )

        for c in part_cues:
            c["startSec"] = round(float(c["startSec"]) + offset_sec, 3)
            c["endSec"] = round(float(c["endSec"]) + offset_sec, 3)
            all_cues.append(c)

        if ckpt_file:
            try:
                ckpt_file.write_text(
                    json.dumps(
                        {
                            "partIndex": part_idx,
                            "detectedLanguage": detected_lang,
                            "cues": part_cues,
                        },
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
            except Exception:
                pass

        if getattr(args, "manifest", None):
            try:
                Path(wav_path).unlink(missing_ok=True)
            except Exception:
                pass

    _emit_progress(96, f"រួចរាល់! ស្រង់បានសរុប {len(all_cues)} ជួរ។")
    print(
        json.dumps(
            {
                "detectedLanguage": detected_lang,
                "cues": all_cues,
            },
            ensure_ascii=False,
        )
    )


def cmd_detect_speakers(args: argparse.Namespace) -> None:
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    cues = analyze_cues_with_audio(
        args.audio,
        payload["cues"],
        detect_speakers=True,
        lip_sync_align=bool(payload.get("lipSyncAlign", True)),
        default_voice=payload.get("defaultVoice", "km-KH-PisethNeural"),
    )
    print(json.dumps({"cues": cues}, ensure_ascii=False))


_GOOGLE_BLOCKED = False
_TRANSLATION_SERVER_MODE = "auto"
_CHINA_MIRROR_URL = ""
_LINGVA_ENDPOINTS = [
    "https://lingva.ml",
    "https://lingva.lunar.icu",
]


def infer_source_lang(text: str, source_lang: str) -> str:
    s = (source_lang or "auto").strip()
    if s and s.lower() != "auto":
        if s.lower() in ("zh", "zh-cn", "chinese"):
            return "zh-CN"
        return s
    if re.search(r"[\u3040-\u30ff]", text):
        return "ja"
    if re.search(r"[\uac00-\ud7af]", text):
        return "ko"
    if re.search(r"[\u0e00-\u0e7f]", text):
        return "th"
    if CJK_RE.search(text):
        return "zh-CN"
    return "en"


def mymemory_translate_text(text: str, source_lang: str, target_lang: str) -> str:
    if not text.strip():
        return ""
    sl = infer_source_lang(text, source_lang)
    tl = "km" if target_lang.lower().startswith(("km", "khmer")) else target_lang
    q = urllib.parse.quote(text)
    url = (
        f"https://api.mymemory.translated.net/get?q={q}"
        f"&langpair={urllib.parse.quote(sl + '|' + tl)}"
        f"&de=bunyimstudio@gmail.com"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if int(data.get("responseStatus", 0)) == 429:
        raise RuntimeError("MyMemory rate limit")
    tr = str(data.get("responseData", {}).get("translatedText", "")).strip()
    return tr


def google_translate_raw(text: str, source_lang: str, target_lang: str) -> str:
    if not text.strip():
        return ""
    sl = "zh-CN" if (source_lang == "auto" and CJK_RE.search(text)) else (
        "auto" if source_lang == "auto" else source_lang
    )
    tl = "km" if target_lang.lower().startswith(("km", "khmer")) else target_lang
    url = "https://translate.googleapis.com/translate_a/single"
    body = urllib.parse.urlencode(
        {
            "client": "gtx",
            "sl": sl,
            "tl": tl,
            "dt": "t",
            "q": text,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    parts = [item[0] for item in data[0] if item and item[0]]
    return "".join(parts).strip()


def repair_mixed_khmer(tr: str, source_lang: str, target_lang: str) -> str:
    if not tr:
        return ""
    if not CJK_RE.search(tr):
        return tr
    # If tr already has Khmer script plus stray CJK characters (like 'ឈប់吹ពោងទៅណា'),
    # translate just each CJK island or remove untranslatable particles cleanly.
    if re.search(r"[\u1780-\u17FF]", tr):
        def _rep(m: re.Match[str]) -> str:
            frag = m.group(0)
            try:
                sub = mymemory_translate_text(frag, source_lang, target_lang)
                if sub and not CJK_RE.search(sub):
                    return sub
            except Exception:
                pass
            return ""

        fixed = re.sub(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+", _rep, tr)
        fixed = clean_khmer_translation(fixed)
        if re.search(r"[\u1780-\u17FF]", fixed):
            return fixed
    return ""


def custom_or_lingva_translate_text(
    text: str, source_lang: str, target_lang: str, base_url: str
) -> str:
    if not text.strip():
        return ""
    sl = infer_source_lang(text, source_lang).split("-")[0].lower()
    tl = "km" if target_lang.lower().startswith(("km", "khmer")) else target_lang
    clean_base = base_url.strip().rstrip("/")
    if not clean_base:
        return ""

    # Support either custom GTX-compatible mirror OR Lingva v1 endpoint
    if "translate_a/single" in clean_base:
        body = urllib.parse.urlencode(
            {"client": "gtx", "sl": sl, "tl": tl, "dt": "t", "q": text}
        ).encode("utf-8")
        req = urllib.request.Request(
            clean_base,
            data=body,
            headers={
                "User-Agent": "Mozilla/5.0",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=14) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return "".join(item[0] for item in data[0] if item and item[0]).strip()

    api_url = f"{clean_base}/api/v1/{urllib.parse.quote(sl)}/{urllib.parse.quote(tl)}/{urllib.parse.quote(text)}"
    req = urllib.request.Request(api_url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=14) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return str(data.get("translation", "")).strip()


def google_clients5_raw(text: str, source_lang: str, target_lang: str) -> str:
    if not text.strip():
        return ""
    sl = "zh-CN" if (source_lang == "auto" and CJK_RE.search(text)) else (
        "auto" if source_lang == "auto" else source_lang
    )
    tl = "km" if target_lang.lower().startswith(("km", "khmer")) else target_lang
    url = "https://clients5.google.com/translate_a/single"
    body = urllib.parse.urlencode(
        {
            "client": "dict-chrome-ex",
            "sl": sl,
            "tl": tl,
            "dt": "t",
            "q": text,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    parts = [item[0] for item in data[0] if item and item[0]]
    return "".join(parts).strip()


def translate_via_server_chain(text: str, source_lang: str, target_lang: str) -> str:
    """Route translation according to server preference (auto | global | china) with seamless automatic failover."""
    global _GOOGLE_BLOCKED
    if not text.strip():
        return ""

    mode = (_TRANSLATION_SERVER_MODE or "auto").lower()
    routes: list[str] = []

    if mode == "china":
        if _CHINA_MIRROR_URL.strip():
            routes.append("custom_china")
        routes.extend(["lingva_0", "clients5", "mymemory", "gtx"])
    elif mode == "global":
        routes.extend(["gtx", "clients5", "lingva_0", "mymemory"])
    else:
        # auto: fastest first, instant failover across Global, Clients5 & China/Mirror routes
        routes.extend(["clients5", "gtx"])
        if _CHINA_MIRROR_URL.strip():
            routes.append("custom_china")
        routes.extend(["lingva_0", "mymemory"])

    for route in routes:
        if route in ("gtx", "clients5") and _GOOGLE_BLOCKED:
            continue
        try:
            if route == "gtx":
                tr = google_translate_raw(text, source_lang, target_lang)
            elif route == "clients5":
                tr = google_clients5_raw(text, source_lang, target_lang)
            elif route == "custom_china":
                tr = custom_or_lingva_translate_text(
                    text, source_lang, target_lang, _CHINA_MIRROR_URL
                )
            elif route == "lingva_0":
                tr = custom_or_lingva_translate_text(
                    text, source_lang, target_lang, _LINGVA_ENDPOINTS[0]
                )
            else:
                tr = mymemory_translate_text(text, source_lang, target_lang)
            if tr and tr.strip():
                return tr.strip()
        except urllib.error.HTTPError as err:
            if err.code == 429 and route in ("gtx", "clients5"):
                _GOOGLE_BLOCKED = True
        except Exception:
            continue
    return ""


def google_translate_line(text: str, source_lang: str, target_lang: str) -> str:
    if not text.strip():
        return ""
    is_khmer = target_lang.lower().startswith(("km", "khmer"))

    tr = translate_via_server_chain(text, source_lang, target_lang)
    if tr:
        if not is_khmer:
            return tr
        repaired = repair_mixed_khmer(tr, source_lang, target_lang)
        if repaired:
            return repaired

    for attempt in range(2):
        try:
            tr = mymemory_translate_text(text, source_lang, target_lang)
            if tr:
                if not is_khmer:
                    return tr
                repaired = repair_mixed_khmer(tr, source_lang, target_lang)
                if repaired:
                    return repaired
        except Exception:
            time.sleep(0.2 * (attempt + 1))

    return text


KHMER_TO_ASCII_DIGITS = str.maketrans("០១២៣៤៥៦៧៨៩", "0123456789")


def dedup_repeated_text(text: str) -> str:
    """Collapse accidental Whisper/MT stuttering loops while preserving all real Khmer words."""
    out = re.sub(r"\s+", " ", text).strip()
    if not out:
        return ""
    # Collapse 3+ consecutive repeats of the same single word
    out = re.sub(r"(\S{2,})(?:\s+\1){2,}", r"\1", out)
    # Collapse repeated multi-word clauses ("A B C A B C" -> "A B C")
    out = re.sub(r"(\S+(?:\s+\S+){1,6})(?:\s*[,។]?\s+\1){1,}", r"\1", out)
    # Collapse long unspaced 12+ char AI loops only when repeated 2+ extra times
    out = re.sub(r"(.{12,}?)\1{2,}", r"\1", out)
    return re.sub(r"\s+", " ", out).strip()


def parse_numbered_translation(raw: str, count: int) -> dict[int, str]:
    tokens = re.split(r"(?:^|\s+)\[\s*(\d+)\s*\]\s*", raw.strip())
    mapped: dict[int, str] = {}
    i = 1
    while i + 1 < len(tokens):
        try:
            idx = int(tokens[i].translate(KHMER_TO_ASCII_DIGITS))
            val = tokens[i + 1].strip()
            if 0 <= idx < count and val:
                mapped[idx] = val
        except ValueError:
            pass
        i += 2
    return mapped


# Common awkward machine-translation Khmer phrasing -> natural spoken Khmer dubbing expressions
KHMER_SPOKEN_POLISH: list[tuple[str, str]] = [
    # Awkward literal pronoun/question calques from Chinese/English MT (preserve natural sentence-end punctuation)
    (r"(?:តើ\s*)?អ្នកចង់ធ្វើអ្វី", "ឯងចង់ធ្វើអី"),
    (r"(?:តើ\s*)?មានអ្វីកើតឡើង", "មានរឿងអី"),
    (r"(?:តើ\s*)?អ្នកសុខសប្បាយជាទេ", "សុខសប្បាយទេ"),
    (r"(?:តើ\s*)?អ្នកកំពុងធ្វើអ្វី", "កំពុងធ្វើអី"),
    (r"គ្មានអ្វីទេ(?=\s|$|[។!?])", "អត់មានអីទេ"),
    (r"ខ្ញុំពិតជាមិនដឹងទេ(?=\s|$|[។!?])", "ខ្ញុំពិតជាអត់ដឹងមែន"),
    (r"ខ្ញុំមិនដឹងទេ(?=\s|$|[។!?])", "ខ្ញុំអត់ដឹងទេ"),
    (r"ខ្ញុំយល់ហើយ(?=\s|$|[។!?])", "ខ្ញុំយល់ហើយ"),
    (r"មិនអីទេ(?=\s|$|[។!?])", "អត់អីទេ"),
    (r"ពិតប្រាកដណាស់(?=\s|$|[។!?])", "ពិតមែនហើយ"),
    (r"មិនគួរឱ្យជឿ(?=\s|$|[។!?])", "មិននឹកស្មានដល់សោះ"),
    (r"ធ្វើដូចម្តេច(?=\s|$|[។!?])", "ធ្វើម៉េចទៅ"),
    (r"ហេតុអ្វីបានជា", "ម៉េចបានជា"),
    (r"នៅពេលដែល", "ពេលដែល"),
    (r"ដើម្បីធ្វើការ", "ដើម្បី"),
    (r"មានសុវត្ថិភាព(?=\s|$|[។!?])", "សុវត្ថិភាព"),
    (r"សូមអភ័យទោស(?=\s|$|[។!?])", "សុំទោសផង"),
    (r"អរគុណច្រើន(?=\s|$|[។!?])", "អរគុណច្រើនណាស់"),
    # Remove accidental duplicate 'តើ'
    (r"តើ\s*តើ", "តើ"),
    # Remove spaces wrongly inserted before Khmer punctuation or inside Khmer words
    (r"\s+([។៕?!,.:;])", r"\1"),
    # Clean stray invisible/zero-width joiners that break TTS word boundaries
    (r"[\u200b\u200c\u200d\ufeff]+", ""),
]


def polish_khmer_dub_line(text: str) -> str:
    cleaned = text.strip()
    if not cleaned:
        return ""
    for pattern, repl in KHMER_SPOKEN_POLISH:
        cleaned = re.sub(pattern, repl, cleaned)
    # Remove space between two consecutive Khmer characters when MT injects word breaks unnaturally
    # Wait carefully: Khmer sentences DO use spaces between phrases/clauses for breath pauses,
    # so only collapse multiple spaces and tidy punctuation spacing.
    cleaned = re.sub(r"([?!។])\s*(?=[^\s])", r"\1 ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip()


def clean_khmer_translation(text: str) -> str:
    # Strip stray batch index artifacts like [0] or [០], polish natural Khmer, preserve all names/words
    cleaned = re.sub(r"^\s*\[\s*\d+\s*\]\s*", "", text.strip())
    if re.search(r"[\u1780-\u17FF]", cleaned):
        cleaned = polish_khmer_dub_line(cleaned)
    cleaned = dedup_repeated_text(cleaned)
    return cleaned.strip()


def translate_batch_chunk(
    chunk: list[dict], source_lang: str, target_lang: str
) -> list[dict]:
    global _GOOGLE_BLOCKED
    is_khmer = target_lang.lower().startswith(("km", "khmer"))
    valid_cues = [(i, c) for i, c in enumerate(chunk) if c["text"].strip()]
    out_map: dict[str, str] = {}
    if not valid_cues:
        return [{"id": c["id"], "translatedText": ""} for c in chunk]

    joined = "\n".join(f"[{idx}] {c['text'].strip()}" for idx, (_, c) in enumerate(valid_cues))
    raw_batch = translate_via_server_chain(joined, source_lang, target_lang)

    if not raw_batch:
        for attempt in range(2):
            try:
                raw_batch = mymemory_translate_text(joined, source_lang, target_lang)
                if raw_batch:
                    break
            except Exception:
                time.sleep(0.25 * (attempt + 1))

    parsed = parse_numbered_translation(raw_batch, len(valid_cues)) if raw_batch else {}

    missing_items: list[tuple[dict, str]] = []
    for local_idx, (_, cue) in enumerate(valid_cues):
        src = cue["text"].strip()
        tr = clean_khmer_translation(parsed.get(local_idx, ""))
        if not tr or (is_khmer and CJK_RE.search(tr)):
            missing_items.append((cue, src))
        else:
            out_map[cue["id"]] = tr

    if missing_items:
        def _repair(item: tuple[dict, str]) -> tuple[str, str]:
            cue, src = item
            fixed = clean_khmer_translation(
                google_translate_line(src, source_lang, target_lang)
            )
            return cue["id"], fixed or src

        with ThreadPoolExecutor(max_workers=8) as repair_pool:
            for cid, fixed_tr in repair_pool.map(_repair, missing_items):
                out_map[cid] = fixed_tr

    return [{"id": c["id"], "translatedText": out_map.get(c["id"], "")} for c in chunk]


def translate_with_free_google(
    cues: list[dict], source_lang: str, target_lang: str
) -> list[dict]:
    # Deduplicate identical spoken phrases so repeated words translate instantaneously
    unique_texts: list[str] = []
    seen_map: dict[str, int] = {}
    cue_to_u_idx: list[int] = []
    for cue in cues:
        txt = cue["text"].strip()
        if not txt:
            cue_to_u_idx.append(-1)
            continue
        if txt not in seen_map:
            seen_map[txt] = len(unique_texts)
            unique_texts.append(txt)
        cue_to_u_idx.append(seen_map[txt])

    unique_cues = [{"id": f"u-{i}", "text": t} for i, t in enumerate(unique_texts)]

    chunks: list[list[dict]] = []
    cur_chunk: list[dict] = []
    cur_chars = 0
    for cue in unique_cues:
        cost = len(cue["text"]) + 6
        if cur_chunk and (cur_chars + cost > 1500 or len(cur_chunk) >= 24):
            chunks.append(cur_chunk)
            cur_chunk = []
            cur_chars = 0
        cur_chunk.append(cue)
        cur_chars += cost
    if cur_chunk:
        chunks.append(cur_chunk)

    tr_by_uid: dict[str, str] = {}
    total_chunks = len(chunks)
    if chunks:
        _emit_progress(8, f"កំពុងបកប្រែអក្សរខ្មែរ {len(unique_cues)} ឃ្លា ({total_chunks} ផ្នែក)...")
        done_chunks = 0
        with ThreadPoolExecutor(max_workers=12) as pool:
            futures = {
                pool.submit(translate_batch_chunk, ch, source_lang, target_lang): len(ch)
                for ch in chunks
            }
            for fut in as_completed(futures):
                res_list = fut.result()
                for item in res_list:
                    tr_by_uid[item["id"]] = item["translatedText"]
                done_chunks += 1
                pct = 10 + int((done_chunks / max(1, total_chunks)) * 84)
                _emit_progress(
                    pct,
                    f"កំពុងបកប្រែខ្មែរ... {done_chunks}/{total_chunks} ផ្នែក ({pct}%)",
                )
        _emit_progress(96, f"បកប្រែខ្មែររួចរាល់ {len(cues)} ជួរ!")

    return [
        {
            "id": cue["id"],
            "translatedText": "" if u_idx < 0 else tr_by_uid.get(f"u-{u_idx}", cue["text"]),
        }
        for cue, u_idx in zip(cues, cue_to_u_idx)
    ]


def build_translation_prompt(
    chunk: list[dict], target_lang: str, custom_context: str, lip_sync: bool = False
) -> str:
    enriched = []
    for c in chunk:
        item = dict(c)
        dur = float(item.get("durationSec") or 0.0)
        if lip_sync and dur > 0:
            item["targetMaxKhmerWords"] = max(2, round(dur * 3.4))
        enriched.append(item)
    payload = json.dumps(enriched, ensure_ascii=False)
    context_note = f"\nExtra style instruction: {custom_context}" if custom_context else ""
    lip_note = (
        "\n- LIP-SYNC STRICT MODE: Match each line's 'targetMaxKhmerWords' and 'durationSec' closely using natural, crisp spoken Khmer so the voice starts when the actor opens their mouth and stops cleanly on lip closure."
        if lip_sync
        else ""
    )
    return (
        f"You are an expert Khmer movie & drama dubbing scriptwriter translating dialogue into super clear, natural spoken {target_lang} (ភាសាខ្មែរនិយាយធម្មជាតិ ច្បាស់ ស្តាប់ងាយយល់).\n"
        "Rules:\n"
        "- Translate the FULL meaning accurately — NEVER skip, truncate, or omit any phrase, and NEVER translate stiffly word-for-word.\n"
        "- Fix any speech-recognition (ASR) homophone typos using story context so every Khmer line makes 100% clear sense when spoken aloud by a voice actor.\n"
        "- Use natural spoken Khmer vocabulary & everyday drama expressions (e.g. បង/អូន/ពូ/មីង/ឯង/ខ្ញុំ/លោក/នាង) matching speaker genderHint (Male=ប្រុស / Female=ស្រី).\n"
        "- STRICT ANTI-REPETITION: NEVER repeat the same word or clause over and over within a line, and NEVER copy-paste the previous line's translation onto a different next line.\n"
        "- Keep phrasing crisp and timed cleanly to each line's 'durationSec' so the dubbed Khmer voice matches lip timing smoothly."
        f"{lip_note}\n"
        "- Output ONLY Khmer (no Chinese/English/Pinyin leftovers unless it is a brand name). Return ONLY a valid JSON array with objects containing 'id', 'translatedText', and optional 'detectedGender' ('Male' or 'Female'). No markdown fences."
        f"{context_note}\n\n"
        f"Input dialogue JSON:\n{payload}"
    )


def parse_json_array(raw_text: str) -> list[dict]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1]
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3]
    start = cleaned.find("[")
    end = cleaned.rfind("]")
    if start != -1 and end != -1:
        cleaned = cleaned[start : end + 1]
    return json.loads(cleaned)


def fill_missing_translations(
    chunk: list[dict], by_id: dict[str, dict], source_lang: str, target_lang: str
) -> list[dict]:
    is_khmer = target_lang.lower().startswith(("km", "khmer"))
    out = []
    prev_tr = ""
    prev_src = ""
    for cue in chunk:
        item = by_id.get(cue["id"], {})
        tr = str(item.get("translatedText", "")).strip()
        if is_khmer and tr:
            tr = clean_khmer_translation(tr)
        cur_src = str(cue.get("text", "")).strip()
        copied_prev = bool(tr) and len(tr) >= 20 and tr == prev_tr and cur_src != prev_src
        if not tr or copied_prev or (is_khmer and CJK_RE.search(tr)):
            try:
                tr = clean_khmer_translation(
                    google_translate_line(cur_src, source_lang, target_lang) or cur_src
                )
            except Exception:
                tr = cur_src
        prev_tr = tr
        prev_src = cur_src
        res_obj = {"id": cue["id"], "translatedText": tr}
        if item.get("detectedGender") in ("Male", "Female"):
            res_obj["detectedGender"] = item["detectedGender"]
        out.append(res_obj)
    return out


def estimate_word_count(text: str) -> int:
    clean = text.strip()
    if not clean:
        return 0
    cjk_chars = len(CJK_RE.findall(clean))
    non_cjk = CJK_RE.sub(" ", clean).strip()
    space_words = len(non_cjk.split()) if non_cjk else 0
    return max(1, round(cjk_chars * 0.6 + space_words))


def chunk_cues_by_lines(
    cues: list[dict], max_lines: int = 300, max_chars: int = 8500
) -> list[list[dict]]:
    chunks: list[list[dict]] = []
    cur: list[dict] = []
    cur_chars = 0
    for cue in cues:
        c_len = len(str(cue.get("text", "")).strip()) + 8
        if cur and (len(cur) >= max_lines or cur_chars + c_len > max_chars):
            chunks.append(cur)
            cur = []
            cur_chars = 0
        cur.append(cue)
        cur_chars += c_len
    if cur:
        chunks.append(cur)
    return chunks


def translate_with_gemini(
    cues: list[dict],
    source_lang: str,
    target_lang: str,
    api_key: str,
    model_name: str,
    custom_context: str,
    lip_sync: bool = False,
) -> list[dict]:
    from google import genai

    client = genai.Client(api_key=api_key)
    chunks = chunk_cues_by_lines(cues, max_lines=300, max_chars=8500)
    total_chunks = len(chunks)
    _emit_progress(8, f"កំពុងផ្ញើ {len(cues)} ជួរទៅ Gemini AI ({total_chunks} ផ្នែក)...")

    def run_chunk(chunk_idx: int, chunk: list[dict]) -> tuple[int, list[dict]]:
        prompt = build_translation_prompt(chunk, target_lang, custom_context, lip_sync=lip_sync)
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                resp = client.models.generate_content(model=model_name, contents=prompt)
                parsed = parse_json_array(resp.text or "[]")
                by_id = {str(item["id"]): item for item in parsed}
                return chunk_idx, fill_missing_translations(chunk, by_id, source_lang, target_lang)
            except Exception as exc:
                last_err = exc
                time.sleep(0.8 * (attempt + 1))
        raise RuntimeError(f"Gemini API failed on batch {chunk_idx + 1}: {last_err}")

    ordered_results: list[list[dict] | None] = [None] * total_chunks
    done_chunks = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(run_chunk, idx, ch) for idx, ch in enumerate(chunks)]
        for fut in as_completed(futures):
            idx, chunk_res = fut.result()
            ordered_results[idx] = chunk_res
            done_chunks += 1
            pct = 10 + int((done_chunks / max(1, total_chunks)) * 84)
            _emit_progress(
                pct,
                f"Gemini AI បកប្រែខ្មែរ... {done_chunks}/{total_chunks} ផ្នែក ({pct}%)",
            )

    results: list[dict] = []
    for part in ordered_results:
        if part:
            results.extend(part)
    _emit_progress(96, f"Gemini AI បកប្រែរួចរាល់ {len(results)} ជួរ!")
    return results


def translate_with_openai_compat(
    cues: list[dict],
    source_lang: str,
    target_lang: str,
    api_key: str,
    base_url: str,
    model_name: str,
    custom_context: str,
    lip_sync: bool = False,
) -> list[dict]:
    endpoint = base_url.rstrip("/") + "/chat/completions"
    batch_size = 50
    chunks = [cues[i : i + batch_size] for i in range(0, len(cues), batch_size)]
    total_chunks = len(chunks)
    _emit_progress(8, f"កំពុងបកប្រែ {len(cues)} ជួរ ({total_chunks} ផ្នែក)...")

    def run_chunk(chunk_idx: int, chunk: list[dict]) -> tuple[int, list[dict]]:
        prompt = build_translation_prompt(chunk, target_lang, custom_context, lip_sync=lip_sync)
        body = json.dumps(
            {
                "model": model_name,
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.2,
            }
        ).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                req = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
                with urllib.request.urlopen(req, timeout=90) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                content = data["choices"][0]["message"]["content"]
                parsed = parse_json_array(content)
                by_id = {str(item["id"]): item for item in parsed}
                return chunk_idx, fill_missing_translations(chunk, by_id, source_lang, target_lang)
            except Exception as exc:
                last_err = exc
                time.sleep(0.8 * (attempt + 1))
        raise RuntimeError(f"LLM API failed on batch {chunk_idx + 1}: {last_err}")

    ordered_results: list[list[dict] | None] = [None] * total_chunks
    done_chunks = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(run_chunk, idx, ch) for idx, ch in enumerate(chunks)]
        for fut in as_completed(futures):
            idx, chunk_res = fut.result()
            ordered_results[idx] = chunk_res
            done_chunks += 1
            pct = 10 + int((done_chunks / max(1, total_chunks)) * 84)
            _emit_progress(
                pct,
                f"កំពុងបកប្រែ... {done_chunks}/{total_chunks} ផ្នែក ({pct}%)",
            )

    results: list[dict] = []
    for part in ordered_results:
        if part:
            results.extend(part)
    _emit_progress(96, f"បកប្រែរួចរាល់ {len(results)} ជួរ!")
    return results


def cmd_translate(args: argparse.Namespace) -> None:
    global _TRANSLATION_SERVER_MODE, _CHINA_MIRROR_URL
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    cues = payload["cues"]
    engine = payload["engine"]
    source_lang = payload.get("sourceLang", "auto")
    target_lang = payload.get("targetLang", "Khmer")
    custom_context = payload.get("customContext", "")
    lip_sync = bool(payload.get("lipSync", False))
    _TRANSLATION_SERVER_MODE = str(payload.get("translationServer", "auto") or "auto")
    _CHINA_MIRROR_URL = str(payload.get("chinaMirrorUrl", "") or "")

    if engine == "gemini":
        api_key = payload.get("geminiApiKey", "")
        if not api_key:
            raise ValueError("Gemini API Key is missing in Settings.")
        results = translate_with_gemini(
            cues,
            source_lang,
            target_lang,
            api_key,
            payload.get("geminiModel", "gemini-2.5-flash"),
            custom_context,
            lip_sync=lip_sync,
        )
    elif engine == "openai-compatible":
        results = translate_with_openai_compat(
            cues,
            source_lang,
            target_lang,
            payload.get("openaiApiKey", ""),
            payload.get("openaiBaseUrl", "https://api.openai.com/v1"),
            payload.get("openaiModel", "gpt-4o-mini"),
            custom_context,
            lip_sync=lip_sync,
        )
    else:
        results = translate_with_free_google(cues, source_lang, target_lang)

    print(json.dumps({"results": results}, ensure_ascii=False))


def _write_silent_mp3(mp3_path: str, srt_path: str | None = None) -> None:
    """Write a short valid silent MPEG-1 Layer III file so punctuation-only cues never stall TTS."""
    # Valid 417-byte 128kbps 44100Hz MPEG-1 Layer III stereo zeroed frame * 6 (~156ms silence)
    silent_frame = bytes.fromhex("fffb9064" + "00" * 413)
    Path(mp3_path).parent.mkdir(parents=True, exist_ok=True)
    Path(mp3_path).write_bytes(silent_frame * 6)
    if srt_path:
        Path(srt_path).write_text("", encoding="utf-8")


def _split_khmer_safe(text: str) -> list[str]:
    """Split text into two balanced parts without breaking Khmer Coeng subscripts or vowel signs."""
    s = text.strip()
    if " " in s:
        words = [w for w in s.split() if w]
        if len(words) >= 2:
            mid = len(words) // 2
            return [" ".join(words[:mid]), " ".join(words[mid:])]
    if len(s) < 8:
        return [s]
    mid = len(s) // 2
    best = mid
    for offset in range(len(s)):
        for idx in (mid + offset, mid - offset):
            if 2 <= idx <= len(s) - 2:
                ch = s[idx]
                prev = s[idx - 1]
                # Break cleanly before a base consonant/ASCII char not chained by Khmer coeng (\u17d2)
                if prev != "\u17d2" and (("\u1780" <= ch <= "\u17a2") or ch.isalnum()):
                    best = idx
                    return [s[:best].strip(), s[best:].strip()]
    return [s[:mid].strip(), s[mid:].strip()]


async def _edge_tts_stream_bytes(
    text: str,
    voice: str,
    rate: str,
    pitch: str,
    volume: str,
    collect_submaker: bool = False,
) -> tuple[bytes, str]:
    import edge_tts

    comm = edge_tts.Communicate(
        text,
        voice,
        rate=rate,
        pitch=pitch,
        volume=volume,
    )
    audio_bytes = bytearray()
    submaker = edge_tts.SubMaker() if collect_submaker else None

    async def _collect() -> None:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                audio_bytes.extend(chunk["data"])
            elif submaker and chunk["type"] in ("WordBoundary", "SentenceBoundary"):
                submaker.feed(chunk)

    await asyncio.wait_for(_collect(), timeout=28.0)
    return bytes(audio_bytes), (submaker.get_srt() if submaker else "")


async def _synthesize_piece_recursive(
    text: str,
    voice: str,
    rate: str,
    pitch: str,
    volume: str,
    depth: int = 0,
) -> tuple[bytes, str]:
    # Retry intact phrase once at depth 0 before splitting so complete Khmer sentences keep natural prosody
    attempts = 2 if depth == 0 else 1
    for attempt in range(attempts):
        try:
            data, srt = await _edge_tts_stream_bytes(
                text, voice, rate, pitch, volume, collect_submaker=(depth == 0)
            )
            if data and len(data) > 256:
                return data, srt
        except Exception:
            if attempt + 1 < attempts:
                await asyncio.sleep(0.35)

    if depth < 3 and len(text.strip()) >= 12:
        left, right = _split_khmer_safe(text)
        if left and right and left != text and right != text:
            l_bytes, _ = await _synthesize_piece_recursive(left, voice, rate, pitch, volume, depth + 1)
            r_bytes, _ = await _synthesize_piece_recursive(right, voice, rate, pitch, volume, depth + 1)
            combined = l_bytes + r_bytes
            if combined:
                return combined, ""

    return b"", ""


async def synthesize_single_resilient(
    text: str,
    voice: str,
    rate: str,
    pitch: str,
    volume: str,
    mp3_path: str,
    srt_path: str | None = None,
) -> tuple[bool, str]:
    prepared = clean_tts_text(text, strip_punct=False)
    if not prepared or not clean_tts_text(prepared, strip_punct=True):
        _write_silent_mp3(mp3_path, srt_path)
        return True, ""

    # Khmer Edge TTS cannot speak raw Chinese/Japanese/Korean characters
    if voice.startswith("km-") and CJK_RE.search(prepared):
        try:
            translated = await asyncio.to_thread(
                google_translate_line, prepared, "auto", "km"
            )
            if translated.strip():
                prepared = clean_tts_text(translated, strip_punct=False)
        except Exception:
            pass

    fallback_voice = (
        "km-KH-SreymomNeural"
        if "sreymom" in voice.lower() or "female" in voice.lower()
        else "km-KH-PisethNeural"
    )
    last_err = ""
    for attempt in range(4):
        candidate = (
            clean_tts_text(prepared, strip_punct=True)
            if attempt >= 1
            else prepared
        )
        cur_pitch = "+0Hz" if attempt >= 2 else pitch
        cur_rate = "+0%" if attempt >= 3 else rate
        cur_voice = voice if attempt < 3 else fallback_voice
        if not candidate:
            _write_silent_mp3(mp3_path, srt_path)
            return True, ""

        try:
            audio_bytes, srt_text = await _edge_tts_stream_bytes(
                candidate,
                cur_voice,
                cur_rate,
                cur_pitch,
                volume,
                collect_submaker=bool(srt_path),
            )
            if len(audio_bytes) > 0:
                Path(mp3_path).parent.mkdir(parents=True, exist_ok=True)
                Path(mp3_path).write_bytes(audio_bytes)
                if srt_path:
                    Path(srt_path).write_text(srt_text, encoding="utf-8")
                return True, ""

            last_err = "No audio received from Edge TTS"
        except Exception as exc:
            last_err = f"{type(exc).__name__}: {exc}"

        await asyncio.sleep(0.15 * (attempt + 1))

    # Auto-heal Khmer word-cluster NoAudioReceived crashes by splitting cleanly into speakable sub-clauses
    stripped = clean_tts_text(prepared, strip_punct=True)
    if stripped:
        combined_bytes, _ = await _synthesize_piece_recursive(
            stripped, fallback_voice, "+0%", "+0Hz", volume, depth=0
        )
        if len(combined_bytes) > 0:
            Path(mp3_path).parent.mkdir(parents=True, exist_ok=True)
            Path(mp3_path).write_bytes(combined_bytes)
            if srt_path:
                Path(srt_path).write_text("", encoding="utf-8")
            return True, ""

    return False, last_err or "Edge TTS synthesis failed"


def cmd_synthesize_one(args: argparse.Namespace) -> None:
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    ok, err = asyncio.run(
        synthesize_single_resilient(
            text=payload["text"],
            voice=payload["voice"],
            rate=payload.get("rate", "+0%"),
            pitch=payload.get("pitch", "+0Hz"),
            volume=payload.get("volume", "+0%"),
            mp3_path=payload["mp3Path"],
            srt_path=payload.get("srtPath"),
        )
    )
    if not ok:
        raise RuntimeError(err)
    print(json.dumps({"ok": True}))


async def run_batch_synthesis(items: list[dict]) -> list[dict]:
    sem = asyncio.Semaphore(28)
    total = len(items)
    done = 0

    async def process_item(item: dict) -> dict:
        nonlocal done
        async with sem:
            ok, err = await synthesize_single_resilient(
                text=item["text"],
                voice=item["voice"],
                rate=item.get("rate", "+0%"),
                pitch=item.get("pitch", "+0Hz"),
                volume=item.get("volume", "+0%"),
                mp3_path=item["mp3Path"],
                srt_path=None,
            )
            done += 1
            if done == total or total <= 120 or done % 2 == 0:
                pct = int((done / max(1, total)) * 100)
                _emit_progress(pct, f"កំពុងបង្កើតសំឡេងខ្មែរ... {done}/{total} ជួរ")
            return {
                "id": item["id"],
                "ok": ok,
                "mp3Path": item["mp3Path"] if ok else None,
                "error": err if not ok else None,
            }

    return await asyncio.gather(*(process_item(it) for it in items))


def cmd_synthesize_batch(args: argparse.Namespace) -> None:
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    results = asyncio.run(run_batch_synthesis(payload["items"]))
    print(json.dumps({"results": results}, ensure_ascii=False))


def cmd_recap(args: argparse.Namespace) -> None:
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    tone = payload.get("tone", "dramatic")
    duration = float(payload.get("durationSec", 60))
    frame_paths = payload.get("frames", [])
    transcript_text = payload.get("transcriptText", "")
    engine = payload.get("engine", "gemini")

    tone_desc = {
        "dramatic": "Dramatic, emotional Khmer movie storytelling",
        "funny": "Witty, entertaining, humorous Khmer movie recap",
        "suspense": "Tense, mysterious, gripping Khmer thriller narration",
        "documentary": "Clear, calm, informative Khmer narration",
    }.get(tone, "Dramatic Khmer movie storytelling")

    prompt = (
        f"Create a {tone_desc} script in natural spoken Khmer for a video of {duration:.1f} seconds.\n"
        "Divide the narration into timed cues covering the video from 0s to the end.\n"
        "Return ONLY a JSON array of objects: "
        '[{"id":"recap-1","startSec":0,"endSec":6.5,"sourceText":"scene note","translatedText":"Khmer narration"}].\n'
        f"Dialogue/Transcript context (if any):\n{transcript_text[:6000]}"
    )

    raw_text = ""
    if engine == "gemini" and payload.get("geminiApiKey"):
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=payload["geminiApiKey"])
        contents = [prompt]
        for fpath in frame_paths[:16]:
            if os.path.exists(fpath):
                img_bytes = Path(fpath).read_bytes()
                contents.append(
                    types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg")
                )
        resp = client.models.generate_content(
            model=payload.get("geminiModel", "gemini-2.5-flash"),
            contents=contents,
        )
        raw_text = resp.text or "[]"
    elif engine == "openai-compatible" and payload.get("openaiBaseUrl"):
        endpoint = payload["openaiBaseUrl"].rstrip("/") + "/chat/completions"
        body = json.dumps(
            {
                "model": payload.get("openaiModel", "gpt-4o-mini"),
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.6,
            }
        ).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if payload.get("openaiApiKey"):
            headers["Authorization"] = f"Bearer {payload['openaiApiKey']}"
        req = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        raw_text = data["choices"][0]["message"]["content"]
    else:
        if not transcript_text.strip():
            raise ValueError(
                "AI Recap needs either a Gemini/OpenAI API key or an existing transcript to summarize."
            )
        lines = [ln.strip() for ln in transcript_text.splitlines() if ln.strip()]
        chunk_count = min(max(3, len(lines) // 3), 12)
        step = max(1, len(lines) // chunk_count)
        slot_dur = max(3.0, duration / max(1, chunk_count))
        cues = []
        for idx in range(chunk_count):
            snippet = " ".join(lines[idx * step : (idx + 1) * step])[:220]
            tr = google_translate_line(snippet, "auto", "km")
            cues.append(
                {
                    "id": f"recap-{idx + 1}",
                    "startSec": round(idx * slot_dur, 2),
                    "endSec": round(min(duration, (idx + 1) * slot_dur), 2),
                    "sourceText": snippet,
                    "translatedText": tr,
                }
            )
        print(json.dumps({"cues": cues}, ensure_ascii=False))
        return

    parsed = parse_json_array(raw_text)
    print(json.dumps({"cues": parsed}, ensure_ascii=False))


def cmd_ocr_subtitles(args: argparse.Namespace) -> None:
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    frames = payload.get("frames", [])
    api_key = payload.get("geminiApiKey", "")
    model_name = payload.get("geminiModel", "gemini-2.5-flash")

    if not api_key:
        raise ValueError(
            "OCR អានអក្សរចិន ត្រូវការ Gemini API Key ក្នុង Settings។ (Please add your Gemini API Key in Settings to run Vision OCR.)"
        )

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    all_cues: list[dict] = []
    batch_size = 16

    for b_idx in range(0, len(frames), batch_size):
        chunk = frames[b_idx : b_idx + batch_size]
        prompt = (
            "You are a precise movie subtitle OCR & Khmer translator.\n"
            "Each attached image is a cropped subtitle area from a movie frame at a given timestampSec.\n"
            "Read the hardcoded subtitle text (Chinese/English/etc.) in each frame, merge consecutive frames showing the SAME subtitle into one cue, "
            "and translate EVERY word completely into natural spoken Khmer.\n"
            "Skip frames with NO subtitle text.\n"
            "Return ONLY a JSON array of objects: "
            '[{"startSec": 1.0, "endSec": 3.5, "sourceText": "...", "translatedText": "..."}]. No markdown fences.'
        )
        contents: list = [prompt]
        for fr in chunk:
            fpath = fr["path"]
            if os.path.exists(fpath):
                contents.append(f"Frame timestampSec={fr['timestampSec']}:")
                contents.append(
                    types.Part.from_bytes(
                        data=Path(fpath).read_bytes(), mime_type="image/jpeg"
                    )
                )

        resp = client.models.generate_content(model=model_name, contents=contents)
        parsed = parse_json_array(resp.text or "[]")
        for item in parsed:
            src = str(item.get("sourceText", "")).strip()
            tr = str(item.get("translatedText", "")).strip()
            if not src and not tr:
                continue
            if not tr:
                tr = google_translate_line(src, "auto", "km")
            all_cues.append(
                {
                    "startSec": round(float(item.get("startSec", 0.0)), 3),
                    "endSec": round(float(item.get("endSec", 2.0)), 3),
                    "sourceText": src,
                    "translatedText": tr,
                }
            )

    print(json.dumps({"cues": all_cues}, ensure_ascii=False))


def cmd_analyze_voice_ref(args: argparse.Namespace) -> None:
    import wave
    import numpy as np

    with wave.open(args.audio, "rb") as wf:
        sr = wf.getframerate()
        pcm = (
            np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(
                np.float32
            )
            / 32768.0
        )

    if len(pcm) < int(0.08 * sr):
        print(
            json.dumps(
                {
                    "pitchHz": 150.0,
                    "gender": "Male",
                    "baseEdgeVoice": "km-KH-PisethNeural",
                    "pitchOffsetHz": 0,
                    "formantShift": 1.0,
                    "warmthDb": 0.0,
                    "rateOffset": 0,
                }
            )
        )
        return

    # 1. Estimate F0 pitch on vocal band [80..450Hz]
    freqs = np.fft.rfftfreq(len(pcm), d=1.0 / sr)
    spec_full = np.fft.rfft(pcm)
    spec_vocal = spec_full.copy()
    spec_vocal[(freqs < 80.0) | (freqs > 450.0)] = 0.0
    vocal = np.fft.irfft(spec_vocal, n=len(pcm)).astype(np.float32)

    min_lag = max(1, int(sr / 340))
    max_lag = max(min_lag + 1, int(sr / 75))
    frame_len = int(0.04 * sr)
    hop = int(0.015 * sr)
    f0s: list[float] = []
    energy_floor = max(0.01, float(np.max(np.abs(vocal))) * 0.16)

    for pos in range(0, len(vocal) - frame_len, hop):
        fr = vocal[pos : pos + frame_len]
        if float(np.sqrt(np.mean(fr * fr))) < energy_floor:
            continue
        fr = fr - float(np.mean(fr))
        ac = np.correlate(fr, fr, mode="full")[frame_len - 1 :]
        if ac[0] <= 0:
            continue
        band = ac[min_lag:max_lag]
        if len(band) == 0:
            continue
        pk = int(np.argmax(band))
        if band[pk] / ac[0] > 0.42:
            f0s.append(sr / (min_lag + pk))

    pitch_hz = float(np.median(f0s)) if f0s else 150.0
    gender = "Female" if pitch_hz >= 170.0 else "Male"
    base_voice = "km-KH-SreymomNeural" if gender == "Female" else "km-KH-PisethNeural"
    ref_base_f0 = 238.0 if gender == "Female" else 143.0

    # 2. Spectral centroid & 3-band signature (warmth + air presence)
    mag = np.abs(spec_full)
    mask = (freqs >= 200.0) & (freqs <= 4200.0)
    band_mag = mag[mask]
    band_freqs = freqs[mask]
    centroid = (
        float(np.sum(band_freqs * band_mag) / (np.sum(band_mag) + 1e-9))
        if np.sum(band_mag) > 0
        else 1100.0
    )
    body_e = float(np.mean(mag[(freqs >= 280.0) & (freqs <= 1600.0)]) + 1e-9)
    air_e = float(np.mean(mag[(freqs >= 1800.0) & (freqs <= 4200.0)]) + 1e-9)
    presence_ratio = air_e / body_e
    presence_db = round(max(-4.5, min(4.5, (presence_ratio - 0.55) * 6.0)), 1)

    # 3. Estimate speaking tempo offset from envelope peaks
    env_step = max(1, int(0.025 * sr))
    env = [
        float(np.sqrt(np.mean(vocal[i : i + env_step] ** 2)))
        for i in range(0, max(1, len(vocal) - env_step), env_step)
    ]
    rate_offset = 0
    if len(env) >= 6:
        e_peak = max(env)
        peaks = sum(
            1
            for i in range(1, len(env) - 1)
            if env[i] > env[i - 1] and env[i] > env[i + 1] and env[i] > e_peak * 0.25
        )
        syll_rate = peaks / max(0.3, len(pcm) / sr)
        rate_offset = int(max(-10, min(14, round((syll_rate - 4.2) * 3.5))))

    # Compute natural human-standard timbre cloning parameters (avoid robotic over-shifting)
    pitch_ratio = max(0.86, min(1.16, pitch_hz / ref_base_f0))
    formant_shift = round(1.0 + (pitch_ratio - 1.0) * 0.45, 3)
    formant_shift = max(0.92, min(1.08, formant_shift))
    pitch_offset_hz = int(max(-12, min(12, round((pitch_hz - ref_base_f0) * 0.42))))
    warmth_db = round(max(-3.2, min(3.2, (1180.0 - centroid) / 210.0)), 1)
    presence_db = round(max(-2.8, min(2.8, presence_db)), 1)

    print(
        json.dumps(
            {
                "pitchHz": round(pitch_hz, 1),
                "gender": gender,
                "baseEdgeVoice": base_voice,
                "pitchOffsetHz": pitch_offset_hz,
                "formantShift": formant_shift,
                "warmthDb": warmth_db,
                "presenceDb": presence_db,
                "rateOffset": rate_offset,
                "humanize": True,
            }
        )
    )


def _extract_cepstral_envelope(pcm, sr: int, n_fft: int = 512, hop: int = 128):
    import numpy as np

    if len(pcm) < n_fft:
        return np.zeros(n_fft // 2 + 1, dtype=np.float32)

    win = np.hanning(n_fft).astype(np.float32)
    frames = []
    rms_list = []
    for pos in range(0, len(pcm) - n_fft + 1, hop):
        fr = pcm[pos : pos + n_fft] * win
        rms = float(np.sqrt(np.mean(fr * fr)))
        frames.append(fr)
        rms_list.append(rms)

    if not frames:
        return np.zeros(n_fft // 2 + 1, dtype=np.float32)

    rms_arr = np.array(rms_list, dtype=np.float32)
    thresh = max(1e-4, float(np.max(rms_arr)) * 0.16)
    active = [frames[i] for i, r in enumerate(rms_list) if r >= thresh]
    if not active:
        active = frames

    mat = np.stack(active, axis=0)
    mags = np.abs(np.fft.rfft(mat, axis=1)) + 1e-6
    mean_log_mag = np.mean(np.log(mags), axis=0)

    # Cepstral liftering: smooth formant envelope preserving crisp consonant intelligibility
    mirror = np.concatenate([mean_log_mag, mean_log_mag[-2:0:-1]])
    ceps = np.fft.rfft(mirror)
    cutoff = max(24, min(36, n_fft // 32))
    ceps[cutoff:] = 0.0
    env_full = np.real(np.fft.irfft(ceps, n=len(mirror)))
    return env_full[: len(mean_log_mag)].astype(np.float32)


def cmd_convert_voice_timbre(args: argparse.Namespace) -> None:
    import wave
    import numpy as np

    with wave.open(args.src, "rb") as wf:
        sr = wf.getframerate()
        src_pcm = (
            np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(
                np.float32
            )
            / 32768.0
        )

    with wave.open(args.ref, "rb") as wf:
        ref_sr = wf.getframerate()
        ref_pcm = (
            np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(
                np.float32
            )
            / 32768.0
        )

    if len(src_pcm) < 600 or len(ref_pcm) < 600:
        Path(args.out).write_bytes(Path(args.src).read_bytes())
        return

    # Resample ref to match src_sr linearly if needed
    if ref_sr != sr and ref_sr > 0:
        new_len = max(1, int(len(ref_pcm) * sr / ref_sr))
        ref_pcm = np.interp(
            np.linspace(0, len(ref_pcm) - 1, new_len),
            np.arange(len(ref_pcm)),
            ref_pcm,
        ).astype(np.float32)

    # Studio 24kHz window for clean, natural human formant shaping (zero comb artifacts)
    n_fft = 1024 if sr >= 20000 else 512
    hop = n_fft // 4
    strength = min(0.68, float(getattr(args, "strength", 0.56)))

    src_env = _extract_cepstral_envelope(src_pcm, sr, n_fft=n_fft, hop=hop)
    ref_env = _extract_cepstral_envelope(ref_pcm, sr, n_fft=n_fft, hop=hop)

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / max(8000, sr))
    band_weight = np.zeros_like(freqs, dtype=np.float32)
    for idx, f in enumerate(freqs):
        if 120.0 <= f <= 5800.0:
            band_weight[idx] = 1.0
        elif 85.0 <= f < 120.0:
            band_weight[idx] = (f - 85.0) / 35.0
        elif 5800.0 < f <= 7400.0:
            band_weight[idx] = (7400.0 - f) / 1600.0

    log_diff = (ref_env - src_env) * strength * band_weight
    ratio = np.exp(np.clip(log_diff, math.log(0.60), math.log(1.65))).astype(
        np.float32
    )

    win = np.hanning(n_fft).astype(np.float32)
    padded_len = len(src_pcm) + n_fft
    padded = np.zeros(padded_len, dtype=np.float32)
    padded[: len(src_pcm)] = src_pcm

    out_acc = np.zeros(padded_len, dtype=np.float32)
    win_acc = np.zeros(padded_len, dtype=np.float32)

    for pos in range(0, len(src_pcm), hop):
        fr = padded[pos : pos + n_fft] * win
        spec = np.fft.rfft(fr)
        spec_mod = spec * ratio
        synth = np.real(np.fft.irfft(spec_mod, n=n_fft)).astype(np.float32) * win
        out_acc[pos : pos + n_fft] += synth
        win_acc[pos : pos + n_fft] += win * win

    mask = win_acc > 1e-4
    out_acc[mask] /= win_acc[mask]
    out_pcm = out_acc[: len(src_pcm)]

    # Match source loudness cleanly without clipping
    src_rms = float(np.sqrt(np.mean(src_pcm * src_pcm)) + 1e-6)
    out_rms = float(np.sqrt(np.mean(out_pcm * out_pcm)) + 1e-6)
    out_pcm = out_pcm * min(2.2, src_rms / out_rms)
    peak = float(np.max(np.abs(out_pcm)) + 1e-6)
    if peak > 0.94:
        out_pcm = out_pcm * (0.94 / peak)

    pcm_i16 = np.clip(out_pcm * 32767.0, -32767, 32767).astype(np.int16)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    with wave.open(args.out, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm_i16.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)

    p_tr = sub.add_parser("transcribe")
    p_tr.add_argument("--audio", required=False, default="")
    p_tr.add_argument("--manifest", required=False, default="")
    p_tr.add_argument("--checkpoint-dir", required=False, default="")
    p_tr.add_argument("--total-duration", type=float, default=0.0)
    p_tr.add_argument("--language", default="auto")
    p_tr.add_argument("--model", default="base")
    p_tr.add_argument("--detect-speakers", action="store_true")
    p_tr.add_argument("--lip-sync-align", action="store_true")
    p_tr.add_argument("--default-voice", default="km-KH-PisethNeural")

    p_ds = sub.add_parser("detect-speakers")
    p_ds.add_argument("--audio", required=True)
    p_ds.add_argument("--input", required=True)

    p_tl = sub.add_parser("translate")
    p_tl.add_argument("--input", required=True)

    p_s1 = sub.add_parser("synthesize-one")
    p_s1.add_argument("--input", required=True)

    p_sb = sub.add_parser("synthesize-batch")
    p_sb.add_argument("--input", required=True)

    p_rc = sub.add_parser("recap")
    p_rc.add_argument("--input", required=True)

    p_ocr = sub.add_parser("ocr-subtitles")
    p_ocr.add_argument("--input", required=True)

    p_vr = sub.add_parser("analyze-voice-ref")
    p_vr.add_argument("--audio", required=True)

    p_cv = sub.add_parser("convert-voice-timbre")
    p_cv.add_argument("--src", required=True)
    p_cv.add_argument("--ref", required=True)
    p_cv.add_argument("--out", required=True)
    p_cv.add_argument("--strength", type=float, default=0.82)

    args = parser.parse_args()
    if args.command == "transcribe":
        cmd_transcribe(args)
    elif args.command == "detect-speakers":
        cmd_detect_speakers(args)
    elif args.command == "translate":
        cmd_translate(args)
    elif args.command == "synthesize-one":
        cmd_synthesize_one(args)
    elif args.command == "synthesize-batch":
        cmd_synthesize_batch(args)
    elif args.command == "recap":
        cmd_recap(args)
    elif args.command == "ocr-subtitles":
        cmd_ocr_subtitles(args)
    elif args.command == "analyze-voice-ref":
        cmd_analyze_voice_ref(args)
    elif args.command == "convert-voice-timbre":
        cmd_convert_voice_timbre(args)


if __name__ == "__main__":
    main()
