"""OmniVoice's own decoding loop, doing less work for the same words.

It fills in a passage over several passes. Each pass runs the model twice, once
with the text and the narrator's clip and once without, and pushes the first away
from the second ("guidance"). The second run changes slowly, so here it is only
redone every few passes. Settings are otherwise the ones in mlx-audio 0.6.13.
"""

import math

import mlx.core as mx
import mlx.nn as nn

GUIDANCE, NOISE, LAYERS, SHIFT = 2.0, 5.0, 5.0, 0.1


def unmask(model, ids, audio, length, steps, blind_every=2):
    """ids, audio: the whole prompt, ending in `length` blanks. Returns the filled-in blanks."""
    books, blank, size = model.config.num_audio_codebook, model.config.audio_mask_id, model.config.audio_vocab_size
    times = [SHIFT * t / (1 + (SHIFT - 1) * t) for t in (i / steps for i in range(steps + 1))]
    head, now, blind_audio = ids[:, :-length], ids[0, -length:], audio[:, -length:]
    order = mx.arange(books, dtype=mx.float32) * LAYERS
    never = mx.arange(size) == blank
    blind = None
    for step in range(steps):
        seen = nn.log_softmax(model(mx.concatenate([head, now[None]], axis=1), audio)[0, -length:], axis=-1)
        if step % blind_every == 0:
            blind = nn.log_softmax(model(now[None], blind_audio)[0], axis=-1)
        odds = mx.where(never, -float("inf"), nn.log_softmax(seen + GUIDANCE * (seen - blind), axis=-1))
        sure = (mx.max(odds, axis=-1) - order) / NOISE
        sure = sure - mx.log(-mx.log(mx.random.uniform(shape=sure.shape) + 1e-10) + 1e-10)
        empty = now == blank
        total = length * books
        count = total if step == steps - 1 else max(1, math.ceil(total * (times[step + 1] - times[step])))
        rank = mx.argsort(mx.argsort(-mx.where(empty, sure, -float("inf")).reshape(-1)))
        now = mx.where((rank < count).reshape(length, books) & empty, mx.argmax(odds, axis=-1), now)
        mx.eval(now, blind)
    return mx.where(now == blank, 0, now)
