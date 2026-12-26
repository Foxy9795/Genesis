"""Render the original Genesis ambient loop with no external assets."""
from array import array
from math import exp, sin, tau
from pathlib import Path
from wave import open as wav_open

root = Path(__file__).resolve().parents[1]
track = root / "scripts/audio-source/genesis-ambient.wav"
sample_rate, duration = 22_050, 32
chords = (
    (110, 164.81, 220, 261.63),
    (87.31, 130.81, 174.61, 261.63),
    (130.81, 196, 261.63, 329.63),
    (98, 146.83, 196, 293.66),
)
motifs = (440, 392, 523.25, 587.33, 392, 440, 349.23, 329.63)
frames = array("h")
for i in range(sample_rate * duration):
    t = i / sample_rate
    tone = 0.0
    for section, chord in enumerate(chords):
        offset = (t - (section * 8 - 2)) % duration
        if offset >= 12:
            continue
        swell = sin(tau * offset / 24) ** 2
        for voice, hertz in enumerate(chord):
            phase = tau * hertz * offset
            tone += swell * (0.040 * sin(phase) + 0.008 * sin(phase * 2)
                + 0.005 * sin(phase * 3 + 0.2 * voice)) / (1 + 0.3 * voice)
    for note, pitch in enumerate(motifs):
        age = (t - (1.5 + 4 * note)) % duration
        if age >= 4:
            continue
        envelope = (1 - exp(-15 * age)) * exp(-1.4 * age) * (1 - age / 4)
        tone += 0.042 * envelope * (sin(tau * pitch * age) + 0.16 * sin(tau * pitch * age * 2))
    frames.append(round(tone * 31000))

track.parent.mkdir(parents=True, exist_ok=True)
with wav_open(str(track), "wb") as stream:
    stream.setnchannels(1)
    stream.setsampwidth(2)
    stream.setframerate(sample_rate)
    stream.writeframes(frames.tobytes())
print(track)
