# Chat with singaseong

A text chat page where students talk with an AI version of the teacher. It is served at
**https://singaseong.uk/chatwithsingaseong/** (GitHub Pages for this repository, under the
singaseong.uk site).

| File | What it does |
| --- | --- |
| `index.html` | Page markup: header, notice, message list, message box, send button, and the bottom banner ad. A nonce-based Content-Security-Policy lets only this page's scripts and Google's ad script run. |
| `chat.css` | Styles that match the home page (purple gradient, rounded cards). Mobile first, and no web fonts. |
| `chat.js` | Sends the last 8 messages to the Worker, then shows the reply, the crisis help card or a notice. |
| `ads.js` | Asks AdSense for non-personalized ads only, then fills the banner. |
| `privacy.html` | 개인정보 처리방침 (Privacy Policy), linked from the bottom of the chat page and from the notice. It runs no scripts. |
| `visits.js` | Counts the visit and shows "오늘 방문 N · 전체 N" just above the ad. |
| `visits-worker/` | Source of the `singaseong-visits` Cloudflare Worker (`worker.js`) and its D1 table (`schema.sql`). |

## How it works

The browser sends `POST {"messages":[{"role":"user"|"assistant","content":"..."}]}` to the Cloudflare
Worker at `https://singaseong.uk/chatwithsingaseong/api/chat` (a Workers route on the site). The Worker holds the OpenAI key and the
system prompt, checks every message and reply, and enforces the daily limit for each IP address. No API key is ever in this
repository or in the page.

The conversation logic is a text-only port of pi5brain, the teacher's Raspberry Pi desk companion
(`companion/core.py`). pi5brain's camera, Raspberry Pi and Google Sheets parts are left out.

| pi5brain | Here |
| --- | --- |
| `SYSTEM` prompt and persona, built next to the API key | The Worker's system prompt. The page opens with the persona's greeting as the first assistant turn. |
| `history = deque(maxlen=...)` | Turns are kept in this tab's memory only. The last 8 are sent with each message. |
| `plain()` | Replies are shown as plain text, without Markdown bold, headings or link targets. |
| `asyncio.Lock`, failure cooldown | One request at a time. Send is disabled while waiting, and there is a 3-second pause after a failed request. |
| `action('comment')` | The **쌤 한마디 · A quick word** button asks for one short joke, word fact or encouraging thought. Earlier comments are in the context, so the AI can avoid repeating them. |
| `redact()` | Phone numbers, email addresses and ID numbers are replaced with `[전화번호]`, `[이메일]` or `[주민등록번호]` before sending, so they never leave the browser. The message is still sent, so the Worker's crisis check always runs. |

A message that was blocked, met the crisis check or failed is left out of the history sent later,
because the Worker checks only the newest message.

The AI introduces itself as **신가성** (AI singaseong). The Worker's system prompt doesn't contain the
teacher's real name. Its rule 10 says the AI never says, guesses or confirms the teacher's real name, any real
school name, city, classes or contact details, even when a student types them first. Otherwise it talks like the
teacher, in the first person. It shares the interests, talents and advice in the Worker's editable lists
(`MY_HOBBIES_AND_INTERESTS`, `MY_TALENTS`, `MY_ADVICE`, `MY_STYLE_SAMPLES`) as its own. If asked whether it's the
real teacher, it says honestly that it's the AI version.

## Rules for students

- The notice at the top says this is an AI version of the teacher, not the real teacher, and that chats aren't read or saved.
- The page's own code stores nothing: no localStorage, sessionStorage, IndexedDB or cookies. The only tracking is
  an anonymous visit count (see below).
  The chat exists only in memory and is cleared on refresh, when the student leaves, or with **새 대화 · New chat**.
- Each message is limited to 500 characters. After the daily limit, the message box stays usable, so crisis words
  (which use no quota) still get the help card.
- A `crisis` answer shows help numbers (109, 1388, 112) and tells the student to talk to a trusted teacher or parent, instead of an AI reply.

## Bottom banner ad

One AdSense banner sits below the message box at the very bottom of the page. It uses the site's existing
display unit (`ca-pub-3360521146359419`, slot `9379245032`) at fixed banner sizes: 320×100 on phones,
468×60 on tablets and 728×90 on desktop. It is not sticky, so it never covers the chat. Replies scroll to just
above the message box, so the ad stays out of view while a student is chatting.

- `ads.js` sets `requestNonPersonalizedAds = 1` before Google's script loads, because students use this page.
- `adsbygoogle.js` is loaded without `?client=`, so AdSense Auto ads can't add in-page, anchor or
  full-screen ads here. Only this one banner is shown.
- Google's ad script may set its own cookies (for example `__gads`), and the notice says so.
  The chat text is never passed to the ad script.
- In AdSense, consider blocking sensitive ad categories (**Brand safety → Content → Blocking controls**)
  and adding `singaseong.uk/chatwithsingaseong` to the Auto ads page exclusions.

## Visitor count

Just above the ad, the page shows today's and the total number of visits. Each page load sends one
`POST /chatwithsingaseong/api/visits/hit?page=chat` (a Workers route on the site) with no body and no cookies.

The `singaseong-visits` Worker stores only numbers in the D1 database `singaseong-visits`: one row per
page and Seoul date, plus a `total` row. Nothing about the visitor (IP address, cookie or user agent) is stored.
"Today" resets at midnight in Korea. It counts only for `https://singaseong.uk` and `https://www.singaseong.uk`,
and only the page name `chat`. Add names to `PAGES` in `visits-worker/worker.js` to count other pages.
It uses D1 rather than KV because the free plan's 1,000 KV writes a day are shared with the chat Worker's rate limit.

- Read the numbers without counting: `curl "https://singaseong.uk/chatwithsingaseong/api/visits/count?page=chat"`
- Redeploy after editing `visits-worker/worker.js`: paste it into the Worker in the Cloudflare dashboard
  (binding `DB` → D1 `singaseong-visits`), or use `wrangler deploy` with a `d1_databases` binding named `DB`.
- If the counter is down, the line simply stays hidden. The chat keeps working.

## Privacy policy

`privacy.html` is the chat's 개인정보 처리방침, written against the Personal Information Protection Act
(Art. 30 items, Art. 26 entrustment, Art. 28-8 overseas transfer), the AI Framework Act (Art. 31 notice)
and AdSense's required privacy disclosures. It covers OpenAI, Cloudflare and GitHub as overseas processors,
Google AdSense as a third party, the age rule (14+, under 19 with a guardian's consent, per OpenAI's terms),
sensitive information, rights, safety measures and the privacy officer (운영자 신가성, admin@singaseong.uk).
Update its 시행일 and keep the old version's date whenever the data flows change: for example a new provider,
a stored field, or the ad being removed.

## Testing on the live site

1. Turn on GitHub Pages for this repository: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**.
2. Open https://singaseong.uk/chatwithsingaseong/ (also linked from the home page).
3. Check these:
   - The notice is at the top. Sending `Hello!` gets a reply, and the line under the box shows how many messages are left today.
   - The send button is disabled while waiting.
   - A message with a crisis word (for example `자해`) shows the help card and no AI reply. Crisis words don't use the daily limit.
   - A phone number such as `010-1234-5678` shows up as `[전화번호]` in the sent message.
   - In a new private (incognito) window, open the chat page directly, without visiting other singaseong.uk pages,
     and chat for a while. DevTools → Application → Local storage, Session storage and IndexedDB stay empty.
     Other pages on singaseong.uk share storage with this one, and any cookies come from Google's ad.
   - Scrolling to the very bottom shows the visitor count, the **광고 · Advertisement** banner, and last the
     **개인정보 처리방침 Privacy Policy** link, which opens `privacy.html`.
     Reloading the page adds 1 to both numbers.
   - In DevTools → Network, chat requests go only to the Worker. Google's ad requests never include chat text.
   - With DevTools → Network set to **Offline**, sending shows a kind message and a **다시 보내기 · Retry** button.

The page only works at `https://singaseong.uk` or `https://www.singaseong.uk`, because the Worker allows only those origins.
Opened anywhere else, it shows a note saying so.

## Changing the scripts or styles

Browsers keep `chat.js`, `visits.js`, `ads.js` and `chat.css` for up to 4 hours, but the page itself for only 10 minutes.
So whenever you change one of those files, also change the `?v=` number after it in `index.html`
(and after `chat.css` in `privacy.html`), for example `chat.js?v=20261213` → `chat.js?v=20261214`.
Without that, visitors can keep running the old file for hours after the change.
