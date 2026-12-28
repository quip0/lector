"""Speaks passages of a book. One JSON request per line in, one JSON reply out.

in:  {"id": 7, "voice": "spencer", "lang": "en", "sentences": ["…", "…"],
      "pause": 0.5, "out": "/path/7.aac"}
out: {"id": 7, "dur": 12.3, "marks": [0, 5.1], "env": "<base64, 10 levels a second>"}
     {"id": 7, "error": "…"}   {"loading": "spencer"}   {"ready": "spencer"}

To add a voice: add it to VOICES here and in app/src/voices.mjs.
"""

import base64
import json
import os
import re
import subprocess
import sys
import traceback
from difflib import SequenceMatcher
from pathlib import Path

import numpy as np

from speakable import speakable

HERE = Path(__file__).parent
RATE = 24000                        # what every voice speaks at, unless its class says otherwise
AAC = 1024                          # samples in a frame of AAC, which gives exact lengths
FFMPEG = next((p for p in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg") if os.path.exists(p)), "ffmpeg")


class Phonon:
    rate = RATE

    def __init__(self, voice):
        import ptts
        self.tts = ptts.TTS("hf://gradium/phonon-31m-en", lang="en", quant="q8")
        self.tts.add_voice("v", str(HERE / "voices" / f"{voice}.safetensors"))

    def speak(self, text, lang, seed):
        return self.tts.synth(text, voice="v", seed=seed)


class Mlx:
    rate = RATE

    def __init__(self, repo):
        from mlx_audio.tts.utils import load_model
        self.model = load_model(repo)

    def run(self, seed, **args):
        import mlx.core as mx
        mx.random.seed(seed)
        out = [np.array(r.audio.astype(mx.float32)).reshape(-1) for r in self.model.generate(**args)]
        mx.clear_cache()
        return np.concatenate(out)


class Ears:
    """Listens back to a passage. Every one of these voices now and then drops,
    adds or blurs a word, so a passage with a slip in it is said again."""

    def __init__(self):
        from mlx_audio.stt.utils import load_model
        self.model = load_model("mlx-community/whisper-small.en-asr-fp16")

    def slips(self, text, wav, rate):
        import mlx.core as mx
        n = int(len(wav) * 16000 / rate)
        at16 = np.interp(np.arange(n) * rate / 16000, np.arange(len(wav)), wav).astype("float32")
        heard = self.model.generate(mx.array(np.concatenate([np.zeros(4000, "float32"), at16, np.zeros(8000, "float32")])), language="en").text
        return slips(text, speakable(heard))


def slips(said, heard):
    """The places where what was heard is not just another spelling of what was said."""
    a, b = ([w for w in map(plain, re.split(r"[^\w']+", t)) if w] for t in (said, heard))
    out = []
    for kind, i, j, x, y in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        one, two = "".join(a[i:j]), "".join(b[x:y])
        if kind != "equal" and SequenceMatcher(None, one, two, autojunk=False).ratio() < (0.6 if len(one) > 4 else 0.75):
            out.append((one, two))
    return out


class Copied(Mlx):
    """For models with no narrators of their own: copies one clip that the model once made up."""

    CLIP = ("The evening was still, and the lamps along the river had just been lit. "
            "He read slowly, as if there were nowhere else to be.")

    def __init__(self, voice):
        super().__init__(self.REPO)
        self.clip = str(HERE / "voices" / f"{voice}.wav")

    def speak(self, text, lang, seed):
        return self.run(seed, text=text, ref_audio=self.clip, ref_text=self.CLIP)


class Omni(Copied):
    """Speaks through unmask.py. The clip is part of the work of every pass, so it is a short one."""

    REPO = "mlx-community/OmniVoice-bfloat16"
    CLIP = "The evening was still, and the lamps along the river had just been lit."
    STEPS, BLIND = 16, 3

    def __init__(self, voice):
        super().__init__(voice)
        from mlx_audio.tts.models.omnivoice.duration import RuleDurationEstimator
        from mlx_audio.tts.models.omnivoice.utils import create_voice_clone_prompt
        self.clip = create_voice_clone_prompt(self.clip, tokenizer=self.model.audio_tokenizer, max_duration_s=10.0)
        self.length = RuleDurationEstimator()

    def speak(self, text, lang, seed):
        import mlx.core as mx
        from unmask import unmask
        mx.random.seed(seed)
        n = max(10, int(self.length.estimate_duration(text, "Nice to meet you.", 25) * 1.15))
        style, words = self.model._tokenize_style_and_text(text=text, language=lang, instruct=None, text_tokenizer=self.model.text_tokenizer, denoise=True, ref_text=self.CLIP)
        p = self.model._prepare_inference_inputs(style, words, n, self.clip)
        wav = np.array(self.model.audio_tokenizer.decode(unmask(self.model, p["input_ids"], p["audio_mask"], n, self.STEPS, self.BLIND)).astype(mx.float32)).reshape(-1)
        mx.clear_cache()
        return wav


class Breeze(Copied):
    REPO = "mlx-community/Breeze-TTS-2-mlx-8bit"


class VoxCPM(Copied):
    REPO = "mlx-community/VoxCPM2-8bit"
    rate = 48000


# name: (model, its voice, gain that brings it to about -19 LUFS)
VOICES = {
    "spencer": (Phonon, "phonon-spencer", 1.29),
    "man": (Omni, "omnivoice-man", 1.26),
    "older": (Omni, "omnivoice-older", 0.82),
    "breeze": (Breeze, "breeze-man", 1.8),
    "voxcpm": (VoxCPM, "voxcpm-man", 1.15),
}


def plain(text):
    """Only what can be heard, so spelling and punctuation don't count as mistakes."""
    return re.sub(r"(.)\1", r"\1", re.sub(r"[^a-z]", "", text.lower()))


def loudness(wav, step):
    n = len(wav) // step
    return np.sqrt(np.mean(wav[: n * step].reshape(n, step) ** 2, axis=1)) if n else np.zeros(0)


def trim(wav, rate=RATE):
    """Cuts the silence a model leaves at either end, which varies from passage to passage."""
    step = rate // 100
    loud = np.flatnonzero(loudness(wav, step) > 0.004)
    if not len(loud):
        return wav[:0]
    return wav[max(0, loud[0] - 4) * step : (loud[-1] + 9) * step]


def marks(wav, sentences, rate):
    """Where each sentence starts: about where its length says, moved to the nearest real pause."""
    step = rate // 50
    level = np.convolve(loudness(wav, step), np.ones(7) / 7, "same")
    total, at, out = sum(map(len, sentences)), 0, [0.0]
    for s in sentences[:-1]:
        at += len(s)
        guess = at / total * len(level)
        lo, hi = int(max(out[-1] * 50 + 10, guess - 75)), int(min(len(level) - 5, guess + 75))
        if hi <= lo:
            out.append(round(max(out[-1], guess / 50), 2))
            continue
        near = 1 + np.abs(np.arange(lo, hi) - guess) / 75
        i = lo + int(np.argmin((level[lo:hi] + 0.004) * near))
        while i < hi and level[i] < 0.012:      # to the end of the pause, where the sentence begins
            i += 1
        out.append(round(i / 50, 2))
    return out


def encode(wav, out, rate):
    """Raw AAC frames, which can be joined into an audiobook without encoding twice."""
    tmp = out + ".part"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
                    "-af", "alimiter=limit=0.89:level=false", "-c:a", "aac", "-b:a", "64k", "-f", "adts", tmp],
                   input=wav.astype("<f4").tobytes(), check=True, stderr=subprocess.PIPE)
    data, frames, i = Path(tmp).read_bytes(), 0, 0
    while i + 7 <= len(data):
        i += (data[i + 3] & 3) << 11 | data[i + 4] << 3 | data[i + 5] >> 5
        frames += 1
    os.replace(tmp, out)
    return frames * AAC / rate


class Speaker:
    def __init__(self):
        self.name = self.voice = self.ears = None
        self.takes, self.slips = 0, []

    def load(self, name):
        if name == self.name:
            return
        model, voice, self.gain = VOICES[name]
        self.name = self.voice = None           # let the last one go first; two may not fit
        send(loading=name)
        self.voice, self.name = model(voice), name
        send(ready=name)

    def speak(self, sentences, lang):
        if lang == "en" and not self.ears and not isinstance(self.voice, Phonon):
            self.ears = Ears()                         # Phonon doesn't slip, and is quick because it isn't checked
        said = [speakable(s) if lang == "en" else s for s in sentences]
        said = [s for s in said if any(c.isalnum() for c in s)]
        if not said:
            return np.zeros(self.voice.rate // 5, "float32"), [0.0] * len(sentences)
        text = " ".join(said)
        rate = self.voice.rate
        best, fewest = np.zeros(0, "float32"), None
        seeds = (4242, 7, 99, 12)
        for seed in seeds:
            wav = trim(np.asarray(self.voice.speak(text, lang, seed), "float32").reshape(-1), rate)
            if not len(wav):
                continue
            wrong = self.ears.slips(text, wav, rate) if self.ears and lang == "en" and not isinstance(self.voice, Phonon) else []
            if len(text) / (len(wav) / rate) > 26:       # nobody reads that fast: words were skipped
                wrong = wrong + [("too fast", "")] * 5
            same = fewest is not None and wrong == fewest  # heard the same twice: the listener's mistake, not the voice's
            if fewest is None or len(wrong) < len(fewest):
                best, fewest = wav, wrong
            if not wrong or same:
                break
        self.takes, self.slips = seeds.index(seed) + 1, fewest
        if not len(best):
            raise RuntimeError("the voice made no sound for this passage")
        return best * self.gain, marks(best, sentences, rate)

    def handle(self, r):
        self.load(r["voice"])
        wav, starts = self.speak(r["sentences"], r.get("lang", "en"))
        rate = self.voice.rate
        wav = np.concatenate([wav, np.zeros(int(rate * r.get("pause", 0)), "float32")])
        dur = encode(wav, r["out"], rate)
        env = np.clip(loudness(wav, rate // 10) * 900, 0, 255).astype("uint8")
        send(id=r["id"], takes=self.takes, slips=self.slips, dur=round(dur, 4), marks=starts, env=base64.b64encode(env.tobytes()).decode())


REPLIES = os.fdopen(os.dup(1), "w")
os.dup2(2, 1)                                   # libraries print to stdout; keep that out of the replies


def send(**reply):
    REPLIES.write(json.dumps(reply) + "\n")
    REPLIES.flush()


if __name__ == "__main__":
    speaker = Speaker()
    for line in sys.stdin:
        request = json.loads(line)
        try:
            speaker.handle(request)
        except Exception as err:
            traceback.print_exc()
            send(id=request.get("id"), error=f"{type(err).__name__}: {err}")
