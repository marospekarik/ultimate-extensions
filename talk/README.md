![The Talk button in the composer toolbar](screenshot.webp)

Talk: speak to @ultimate in real time. Gemini 4 Live is only the voice. It relays each request to the shown
conversation as a normal typed message, and speaks a short form of @ultimate's final answer. It decides nothing. It also answers status questions across projects itself (`get_status`, read only, the phone widget summary).

- **Key:** `GEMINI_API_KEY` in ⌘K → Secrets (the free tier works; Google may train on the audio). The server makes a
  one-use ephemeral token locked to the setup, so the key never reaches the page.
- **Talk button** in the composer toolbar: tap to start, tap again to end. The screen stays on (Wake Lock).
- **Ear button:** half duplex. It mutes the microphone while Gemini speaks, for a loudspeaker without echo cancelling.
- **Limits:** the session resumes across Gemini's 10-minute connections, ends after 3 quiet minutes, and shows an error
  when the free tier's 65,000 tokens per minute stops it.
