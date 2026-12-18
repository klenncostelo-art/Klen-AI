# Lobby & chat redesign: notes

Only `public/` changed (`index.html`, `style.css`, `app.js`, `service-worker.js`, new `fonts/`).
`server.js`, `/api/chat`, `/api/status`, storage format, and `pwa.js` are untouched. Chat history
saved by the old version still loads; new messages also store a timestamp (`at`).

Not built, because the backend can't support it (nothing is faked):
- Word-by-word streaming: the server returns each answer in one piece. The waiting state shows real
  info instead (which providers are being asked, a live timer, Stop).
- Like/dislike: there is no feedback endpoint.

To get true streaming later, `/api/chat` would need to stream (SSE) from the providers.

Fonts (SIL OFL): Bricolage Grotesque, Geist, Geist Mono, self-hosted in `public/fonts/`.
After deploying, hard-refresh once so the service worker picks up cache `klen-app-shell-v2`.
