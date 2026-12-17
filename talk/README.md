![The Talk button in the composer toolbar](screenshot.webp)

Talk: a thinking partner in front of @ultimate, in real time, on Gemini 4 Live. It talks your thoughts through with you
and answers simple questions itself; status across projects comes from `get_status` (read only, the phone widget
summary). Only real work or a complex question goes to the shown conversation, as a normal typed message, and Gemini
speaks a short form of @ultimate's final answer.

- **Context:** at the start Gemini gets the project, the shown conversation, its last 6 turns (tool calls left out, each
  cut to 400 characters) and the open question cards. `get_context` reads them again. Questions about the project go to
  @ultimate, never to Gemini's general knowledge.
- **Answers:** an answer that ends with a question card counts, and Gemini says that a card waits. When a run ends with
  no final text, Gemini gets the last text, or "Ultimate finished.".

- **Key:** `GEMINI_API_KEY` in ⌘K → Secrets (the free tier works; Google may train on the audio). The server makes a
  one-use ephemeral token locked to the setup, so the key never reaches the page.
- **Talk button** in the composer toolbar: tap to start, tap again to end. The screen stays on (Wake Lock).
- **Android:** the Ultimate app's native **Talk** screen (`ultimate://talk`) uses this extension's `token` action, instruction and tools without loading the page.
- **Ear button:** half duplex. It mutes the microphone while Gemini speaks, for a loudspeaker without echo cancelling.
- **Limits:** the session resumes across Gemini's 10-minute connections, ends after 3 quiet minutes, and shows an error
  when the free tier's 65,000 tokens per minute stops it.
