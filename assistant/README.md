# AI Reading Assistant

Ask an AI about the book you are reading, without leaving CrossPoint.

## Setup (once)

1. On the reader: Settings -> Connectivity -> Plugins -> Enabled.
2. On the reader: Home -> File Transfer -> Join a Network.
3. In a browser on your phone or computer (same network), open
   http://crosspoint.local and go to the File Manager page.
   Find the AI Reading Assistant card at the bottom.
4. Pick a provider preset, paste your API key, tap Test connection,
   then Save settings. The key is stored in /.crosspoint/assistant.json
   on the SD card - keep the card private.

## In the browser (main flow)

1. Folder -> List books -> choose a book -> Load book.
   (EPUB, TXT and MD books in that folder are listed.)
2. Trim the passage box to your highlight, or use Find in book
   to jump to a word or phrase.
3. Tap a prompt button (Explain, Summarize, Translate, Dictionary,
   Vocabulary, Grammar, Simplify, Key Points, ELI5, Historical
   Context, Flashcards, Identify book) or type Your question.
4. Follow up in Your question; the conversation keeps context.
5. Save note next to book (.md) writes a readable note file beside
   the book. Open it in the Library like any book.
   Append to notebook keeps a running log in this plugin folder.

## On the reader (small Ask screen)

OpenAI-compatible providers only (OpenAI, DeepSeek, OpenRouter,
Groq, Mistral, Ollama, custom). Anthropic/Gemini work in the
browser card above, but not in this on-device screen.

1. In the browser card, trim the passage and tap
   "Send passage to device". Quotes and line breaks are cleaned
   and the passage is shortened to fit the device config limit.
2. On the reader: Home -> Plugins -> AI Assistant.
3. Pick a task (Summarize, Explain, ...). It runs on the synced
   passage right away. Select the answer and open Details to
   read it in full. Press Back to leave.
   Do not press Fetch on the Details screen: this plugin has no
   file to download, that button is part of the generic catalog.
4. For your own question, pick "Ask a question", then use the
   Search action and type on the reader keyboard.
   Avoid " and \ characters in the typed question.

## Limits to know

- The reader must be online (File Transfer, Join a Network) for
  AI calls. Calls are relayed by the reader itself.
- Long answers can hit the relay size cap: keep Max tokens
  around 1200-1500 unless you need more.
- Only the passage you send is seen by the AI. There is no
  access to your highlights or reading position from plugins.
- EPUB text extraction is best-effort (spine order, scripts and
  styles stripped). Image-only/comic books have no text to send.

## Providers

Presets: OpenAI, DeepSeek, OpenRouter, Groq, Mistral, Ollama
(use your PC's LAN address, e.g. http://192.168.1.50:11434/v1),
Anthropic, Google Gemini, OpenAI Responses, or any custom
OpenAI-compatible endpoint. Model lists can be fetched in the
card with "Fetch models".

Full documentation, screenshots-free walkthrough, troubleshooting
and development notes are in the project README on GitHub.
