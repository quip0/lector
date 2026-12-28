# Lector

Reads your EPUB, PDF and text files aloud, with AI voices that run on this Mac. Nothing you add leaves it.

- **Add a book:** drop it on the window, or press +.
- **Make the audio:** pick a voice, and the book starts being made with it. It carries on if you quit and come back. You can listen to what is ready while the rest is made.
- **Phone:** *Send to phone* saves one `.m4b`, with chapters and cover, to the `Lector` folder in iCloud Drive.
- **Chapters:** notes, contents and the like are skipped. *Skip* or *Include* any chapter in the book panel.

## Running it

    npm install
    node scripts/setup-engine.js     # the voices' own Python, about 1 GB
    npm start
    npm run app                      # builds /Applications/Lector.app

It needs `ffmpeg` (`brew install ffmpeg`).

## How it fits together

- `app/` is a plain web page with no Electron in it. `app/src/device.js` is the only file that knows what it runs on, so a phone version replaces that one file.
- `shell/` keeps the library, decides what to make next (nearest the listener first) and writes the `.m4b`.
- `engine/` is the voices, in Python. It takes one passage at a time as a line of JSON.
- OmniVoice runs through `engine/unmask.py`, which does less work per passage than the original loop. `engine.py` listens back to each passage with Whisper and says it again if a word slipped.
- A new voice needs one line in `engine/engine.py` and one in `app/src/voices.mjs`.

Books live in `~/Library/Application Support/Lector`, and so do the voice models.

## Testing

`npm test`. `LECTOR_DATA=/some/folder npm start` uses a throwaway library.
