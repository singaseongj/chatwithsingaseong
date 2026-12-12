/*
 * Chat with singaseong: the browser side of the chat.
 *
 * The conversation logic is a text-only port of singaseongj/pi5brain (companion/core.py):
 *   - Persona: pi5brain builds its system prompt on the backend, next to the API key. Here the
 *     Cloudflare Worker does the same, so the page cannot change it. The page opens with the
 *     persona's greeting as the first assistant turn of the conversation.
 *   - Bounded context: like pi5brain's deque(maxlen=...) history, only recent turns are kept in
 *     this tab's memory, and only the last 8 are sent with each message.
 *   - plain(): replies are shown as plain text, without Markdown emphasis, headings or link targets.
 *   - One request at a time (pi5brain's asyncio.Lock), and a short pause after a failed request
 *     (pi5brain's failure cooldown), so repeated taps don't use up the daily limit.
 *   - Short comments: pi5brain's "comment" action, on a button. Its recent comments are in the context the
 *     AI sees, so it can avoid repeating them.
 *   - redact(): pi5brain replaces secrets before text leaves the app. Here a phone number, email address or
 *     ID number is replaced with a placeholder before the message is sent, so it never leaves the browser.
 *     The message is still sent, so the Worker's crisis check always runs.
 *   - Only exchanges the AI actually answered stay in the context. A message that was blocked, met the
 *     crisis check or failed is left out, because the Worker checks only the newest message.
 *
 * Privacy: nothing is stored. No localStorage, sessionStorage, IndexedDB or cookies. The conversation
 * exists only in this page's memory and is gone when the page is refreshed, closed or left.
 */
(() => {
    'use strict';

    const CONFIG = Object.freeze({
        endpoint: 'https://singaseong-chat.seongj1589.workers.dev/chat',
        allowedOrigins: ['https://singaseong.uk', 'https://www.singaseong.uk'],
        maxChars: 500,          // the Worker refuses a longer message
        sendCount: 8,           // recent messages sent with each request (the Worker keeps 8 too)
        keepCount: 24,          // pi5brain MAX_HISTORY_MESSAGES: turns kept in this tab's memory
        timeoutMs: 45000,
        pauseAfterErrorMs: 3000,
        nearLimit: 450,
    });

    const NAME_AI = 'AI 신가성';
    const NAME_ME = '나 · Me';

    const GREETING =
        '안녕하세요! 저는 AI 신가성이에요. 진짜 신가성 쌤을 본떠 만든 AI라서, 쌤처럼 이야기하고 쌤이 좋아하는 것도 알고 있어요. 🙂\n' +
        '영어 문법, 단어, 글쓰기 피드백, 말하기 연습, 공부 습관은 물론이고, 제가 좋아하는 앱·게임 만들기나 AI 이야기도 환영이에요. 이름 같은 개인정보는 쓰지 않아도 돼요!\n' +
        "Hi! I'm AI 신가성 (singaseong), the AI version of the teacher. Ask me about English, study habits, or the apps, games and AI projects I love making.";

    // pi5brain's "comment" action, adapted for students. Sent on its own: earlier comments are already in the
    // context as assistant turns. (Quoting them here would put AI text through the Worker's crisis check.)
    const COMMENT_PROMPT =
        'Offer one short light joke, fun English word fact, or original encouraging study thought ' +
        'for a high school student, under 25 words. Avoid repeating recent comments. ' +
        'Do not attribute invented quotes to real people.';
    const COMMENT_LABEL = '💬 쌤 한마디 부탁해요! · A quick word, please!';

    const TEXT = {
        blocked: '그 내용은 여기서 이야기할 수 없어요. 영어나 공부 이야기라면 언제든 도와줄게요!\nLet\'s get back to learning!',
        limit: '오늘 대화 횟수를 다 썼어요. 내일 다시 만나요!\nThat\'s all for today. See you tomorrow!',
        errorEn: 'Something went wrong on the chat server. Please try again in a moment.',
        error: '문제가 생겼어요. 잠시 후 다시 보내 주세요.\nSomething went wrong. Please try again in a moment.',
        network: '채팅 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 보내 주세요.\nCouldn\'t reach the chat server. Check your connection and try again.',
        offline: '지금 인터넷에 연결되어 있지 않아요. 연결되면 다시 보내 주세요.\nYou\'re offline. Send again once you\'re connected.',
        timeout: '답장이 너무 오래 걸리네요. 잠시 후 다시 보내 주세요.\nThe reply is taking too long. Please try again.',
        notSent: '보내지 못했어요 · Not sent',
        retry: '다시 보내기 · Retry',
        thinking: '생각 중… · Thinking…',
        tooLong: '500자까지 쓸 수 있어요. · Up to 500 characters.',
        redacted: (ko, en) => `개인정보(${ko})는 [ ]로 가려서 보냈어요. 여기에는 쓰지 말아 주세요. · ` +
            `Your ${en} was hidden before sending. Please don't share personal details here.`,
        wrongSite: '이 페이지는 singaseong.uk 주소에서 열어야 대화할 수 있어요.\nOpen this page at https://singaseong.uk to chat.',
        offlineStatus: '오프라인이에요. 연결되면 다시 보낼 수 있어요. · You\'re offline.',
        confirmClear: '지금 대화를 지우고 새로 시작할까요?\nClear this chat and start over?',
    };

    // pi5brain redact(): personal details are replaced before the text leaves the browser.
    // Each pattern keeps what came before the match in group 1, so only the detail itself is replaced.
    const PERSONAL = [
        { re: /(^|\D)01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g, label: '[전화번호]', ko: '전화번호', en: 'phone number' },
        { re: /(^|[^\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, label: '[이메일]', ko: '이메일 주소', en: 'email address' },
        { re: /(^|\D)\d{6}[-\s]?[1-8]\d{6}(?!\d)/g, label: '[주민등록번호]', ko: '주민등록번호', en: 'ID number' },
    ];

    function redact(text) {
        const found = [];
        let out = text;
        for (const item of PERSONAL) {
            out = out.replace(item.re, (match, before) => {
                if (!found.includes(item)) found.push(item);
                return before + item.label;
            });
        }
        return { text: out, found };
    }

    // pi5brain plain(): drop Markdown emphasis, headings and link targets.
    const LINK = /\[([^\]\n]{1,200})\]\((?:https?:\/\/|www\.)[^)\s]{1,800}\)/g;
    function plain(text) {
        return String(text)
            .replace(LINK, '$1')
            .replace(/\*\*([^*\n]+)\*\*/g, '$1')
            // Only real __emphasis__ (text right against the underscores), so blanks like "She __ (go)" survive.
            .replace(/__(?=[^_\s])([^_\n]*[^_\s])__/g, '$1')
            .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
            .trim();
    }

    const state = {
        history: [],            // { role, content } turns, in memory only
        busy: false,
        limitReached: false,
        pausedUntil: 0,
        remaining: null,
    };

    const $ = (id) => document.getElementById(id);
    let list, form, input, sendBtn, commentBtn, newChatBtn, counter, hint, status, topbar, composerArea;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Small DOM helper: strings become text nodes, never HTML.
    function h(tag, props, ...children) {
        const node = document.createElement(tag);
        if (props) {
            for (const [key, value] of Object.entries(props)) {
                if (key === 'class') node.className = value;
                else node.setAttribute(key, value);
            }
        }
        for (const child of children) {
            if (child !== null && child !== undefined && child !== false) node.append(child);
        }
        return node;
    }

    // Show a new item just above the sticky message box, without scrolling down to the ad below it.
    // An item taller than the space between the header and the message box is shown from its top.
    function reveal(node) {
        if (!node || !node.isConnected) return;
        const top = topbar.getBoundingClientRect().bottom + 8;
        const bottom = window.innerHeight - composerArea.getBoundingClientRect().height - 12;
        const rect = node.getBoundingClientRect();
        let delta = 0;
        if (rect.bottom > bottom) delta = rect.bottom - bottom;
        if (rect.top - delta < top) delta = rect.top - top;
        if (Math.abs(delta) > 1) {
            window.scrollTo({ top: window.scrollY + delta, behavior: reduceMotion ? 'auto' : 'smooth' });
        }
    }

    // ---------------------------------------------------------------- conversation memory

    function remember(turn) {
        state.history.push(turn);
        while (state.history.length > CONFIG.keepCount) state.history.shift();
    }

    function forget(turn) {
        const index = state.history.lastIndexOf(turn);
        if (index !== -1) state.history.splice(index, 1);
    }


    // ---------------------------------------------------------------- rendering

    function addMessage(role, text, { scroll = true } = {}) {
        const mine = role === 'user';
        const node = h('div', { class: 'msg ' + (mine ? 'msg-user' : 'msg-ai') },
            h('span', { class: 'msg-name' }, mine ? NAME_ME : NAME_AI),
            h('div', { class: 'bubble' }, text));
        list.append(node);
        if (scroll) reveal(node);
        return node;
    }

    function addNote(text, kind) {
        const node = h('p', { class: 'note note-' + kind }, text);
        list.append(node);
        reveal(node);
        return node;
    }

    function showTyping() {
        const node = h('div', { class: 'msg msg-ai typing' },
            h('span', { class: 'msg-name' }, NAME_AI),
            h('div', { class: 'bubble' },
                h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
                h('span', null, TEXT.thinking)));
        list.append(node);
        reveal(node);
        return node;
    }

    function helpLine(number, ko, en) {
        return h('li', null,
            h('a', { class: 'care-line', href: 'tel:' + number },
                h('span', { class: 'care-num' }, number),
                h('span', { class: 'care-desc' }, ko, h('span', { class: 'en', lang: 'en' }, en))));
    }

    // Shown instead of an AI reply when the Worker answers "crisis".
    function addCrisisCard() {
        const card = h('section', { class: 'care', role: 'alert', 'aria-label': '도움받을 수 있는 곳 · Where to get help' },
            h('h3', null, '💛 혼자 견디지 않아도 돼요'),
            h('p', null, '많이 힘들었을 것 같아요. 당신은 정말 소중해요. 지금 바로 이야기를 들어 줄 사람이 있어요.',
                h('span', { class: 'en', lang: 'en' }, 'You matter, and you don\'t have to go through this alone. Someone can listen right now.')),
            h('ul', { class: 'care-lines' },
                helpLine('109', '자살예방상담전화 · 24시간', 'Suicide prevention line, 24 hours'),
                helpLine('1388', '청소년상담전화 · 24시간, 문자·카카오톡 가능', 'Youth counseling, 24 hours. Text and KakaoTalk too.'),
                helpLine('112', '위급할 때 · 긴급 신고', 'Emergency')),
            h('p', { class: 'care-adult' }, '믿을 수 있는 선생님이나 부모님께 꼭 지금 이야기해 주세요.',
                h('span', { class: 'en', lang: 'en' }, 'Please talk to a trusted teacher or parent right away.')),
            h('p', null, '이 챗봇은 AI라서 직접 도와줄 수 없어요.',
                h('span', { class: 'en', lang: 'en' }, 'This chatbot is an AI and can\'t get help for you.')));
        card.tabIndex = -1;
        list.append(card);
        // Close the phone keyboard so the help numbers aren't hidden behind it, then show the card from its top
        // (where the numbers are) and move focus there, so screen readers start at the help too.
        if (document.activeElement === input) input.blur();
        reveal(card);
        card.focus({ preventScroll: true });
        return card;
    }

    function markFailed(node, entry) {
        node.classList.add('msg-failed');
        const retry = h('button', { type: 'button', class: 'retry-btn' }, TEXT.retry);
        retry.addEventListener('click', () => {
            if (!canSend()) return;
            input.focus({ preventScroll: true }); // the button is about to disappear; keep focus somewhere useful
            node.remove();
            send(entry);
        });
        node.append(h('span', { class: 'msg-state' }, TEXT.notSent), retry);
        refreshControls();
    }

    // The message reached the Worker but was not passed on to the AI (crisis, blocked, limit).
    function markHeld(node) {
        node.classList.add('msg-held');
    }

    function renderStatus() {
        if (navigator.onLine === false) {
            status.textContent = TEXT.offlineStatus;
        } else if (state.remaining !== null) {
            const n = state.remaining;
            status.textContent = `오늘 남은 메시지 ${n}개 · ${n} ${n === 1 ? 'message' : 'messages'} left today`;
            status.title = '같은 네트워크(학교 와이파이 등)를 쓰는 사람 모두가 함께 써요. · Shared by everyone on the same network.';
        } else {
            status.textContent = '';
        }
    }

    function setHint(text) {
        hint.textContent = text || '';
    }

    function updateCount() {
        const length = input.value.length;
        counter.textContent = `${length} / ${CONFIG.maxChars}`;
        counter.classList.toggle('near', length >= CONFIG.nearLimit);
    }

    function autoGrow() {
        input.style.height = 'auto';
        if (input.value) input.style.height = (input.scrollHeight + 4) + 'px';
    }

    // After the daily limit the message box stays usable: the Worker still answers crisis words
    // (they use no quota) with the help card, and anything else with the limit note again.
    function canSend() {
        return !state.busy && Date.now() >= state.pausedUntil;
    }

    function refreshControls() {
        const ready = canSend();
        sendBtn.disabled = !ready || input.value.trim().length === 0;
        // aria-disabled (not disabled) keeps keyboard focus on the button while a reply is on its way.
        commentBtn.setAttribute('aria-disabled', String(!ready || state.limitReached));
        newChatBtn.disabled = state.busy;
        for (const button of list.querySelectorAll('.retry-btn')) button.disabled = !ready;
    }

    function pauseAfterError() {
        state.pausedUntil = Date.now() + CONFIG.pauseAfterErrorMs;
        setTimeout(refreshControls, CONFIG.pauseAfterErrorMs + 50);
    }

    // ---------------------------------------------------------------- talking to the Worker

    async function postChat(messages) {
        if (navigator.onLine === false) return { kind: 'offline' };
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), CONFIG.timeoutMs);
        try {
            const response = await fetch(CONFIG.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messages }),
                credentials: 'omit',
                cache: 'no-store',
                signal: controller.signal,
            });
            let data = null;
            try {
                data = await response.json();
            } catch (error) {
                if (error && error.name === 'AbortError') throw error;
                data = null;
            }
            if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
                return { kind: response.status === 429 ? 'limit' : 'bad', status: response.status };
            }
            return { kind: 'data', status: response.status, data };
        } catch (error) {
            return { kind: error && error.name === 'AbortError' ? 'timeout' : 'network' };
        } finally {
            clearTimeout(timer);
        }
    }

    function withEnglish(message, english) {
        const text = typeof message === 'string' ? message.trim() : '';
        return text ? text + '\n' + english : TEXT.error;
    }

    function reachLimit(message) {
        state.limitReached = true;
        const text = typeof message === 'string' ? message.trim() : '';
        // Some Worker limit messages are Korean only; always add the English line.
        addNote(!text ? TEXT.limit : /[a-z]/i.test(text) ? text : text + '\nThat\'s all for today. See you tomorrow!', 'limit');
    }

    function handle(result, turn, entry, node) {
        if (result.kind === 'data') {
            const data = result.data;
            if (Number.isFinite(data.remaining)) {
                state.remaining = Math.max(0, Math.floor(data.remaining));
                renderStatus();
            }
            if (data.type === 'reply') {
                const reply = typeof data.reply === 'string' ? plain(data.reply) : '';
                if (reply) {
                    remember({ role: 'assistant', content: reply });
                    addMessage('ai', reply);
                    return;
                }
                forget(turn);
                markFailed(node, entry);
                addNote(TEXT.error, 'error');
                pauseAfterError();
                return;
            }
            forget(turn);
            if (data.type === 'crisis') {
                markHeld(node);
                addCrisisCard();
            } else if (data.type === 'blocked') {
                markHeld(node);
                addNote(typeof data.message === 'string' && data.message.trim() ? data.message.trim() : TEXT.blocked, 'blocked');
            } else if (data.type === 'limit' || result.status === 429) {
                markHeld(node);
                reachLimit(data.message);
            } else {
                markFailed(node, entry);
                addNote(withEnglish(data.message, TEXT.errorEn), 'error');
                pauseAfterError();
            }
            return;
        }
        forget(turn);
        if (result.kind === 'limit') {
            markHeld(node);
            reachLimit(null);
            return;
        }
        markFailed(node, entry);
        addNote(TEXT[result.kind] || TEXT.error, 'error');
        if (result.kind !== 'offline') pauseAfterError();
    }

    // entry: { content: text sent to the AI, display: text shown in the bubble, comment: bool }
    async function send(entry) {
        if (!canSend()) return;
        state.busy = true;
        refreshControls();
        const turn = { role: 'user', content: entry.content };
        remember(turn);
        const node = addMessage('user', entry.display);
        const typing = showTyping();
        try {
            const result = await postChat(state.history.slice(-CONFIG.sendCount));
            typing.remove();
            handle(result, turn, entry, node);
        } catch (error) {
            typing.remove();
            forget(turn);
            markFailed(node, entry);
            addNote(TEXT.error, 'error');
        } finally {
            state.busy = false;
            refreshControls();
        }
    }

    function submitFromInput() {
        if (!canSend()) return;
        const text = input.value.trim();
        if (!text) return;
        if (text.length > CONFIG.maxChars) {
            setHint(TEXT.tooLong);
            return;
        }
        const safe = redact(text);
        input.value = '';
        setHint(safe.found.length
            ? TEXT.redacted(safe.found.map((f) => f.ko).join(', '), safe.found.map((f) => f.en).join(', '))
            : '');
        updateCount();
        autoGrow();
        send({ content: safe.text, display: safe.text, comment: false });
    }

    function greet() {
        addMessage('ai', GREETING, { scroll: false });
        remember({ role: 'assistant', content: GREETING });
    }

    function clearChat() {
        list.replaceChildren();
        state.history = [];
        input.value = '';
        setHint('');
        updateCount();
        autoGrow();
        greet();
        refreshControls();
    }

    // ---------------------------------------------------------------- start

    function init() {
        list = $('messages');
        form = $('composer');
        input = $('message-input');
        sendBtn = $('send-btn');
        commentBtn = $('comment-btn');
        newChatBtn = $('new-chat');
        counter = $('char-count');
        hint = $('composer-hint');
        status = $('status');
        topbar = document.querySelector('.topbar');
        composerArea = document.querySelector('.composer-area');

        input.maxLength = CONFIG.maxChars;

        form.addEventListener('submit', (event) => {
            event.preventDefault();
            // Tapping Send would leave focus on a button that is about to be disabled; keep the message box focused.
            if (document.activeElement === sendBtn) input.focus({ preventScroll: true });
            submitFromInput();
        });

        input.addEventListener('keydown', (event) => {
            // Enter sends, Shift+Enter adds a line. Never send while a Korean IME is still composing.
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submitFromInput();
        });

        input.addEventListener('input', () => {
            updateCount();
            autoGrow();
            if (input.value.length >= CONFIG.maxChars) setHint(TEXT.tooLong);
            else if (hint.textContent) setHint('');
            refreshControls();
        });

        commentBtn.addEventListener('click', () => {
            if (state.limitReached || !canSend()) return;
            send({ content: COMMENT_PROMPT, display: COMMENT_LABEL, comment: true });
        });

        newChatBtn.addEventListener('click', () => {
            if (state.busy) return;
            const started = state.history.some((turn) => turn.role === 'user') || list.children.length > 1;
            if (started && !window.confirm(TEXT.confirmClear)) return;
            clearChat();
            input.focus();
        });

        window.addEventListener('online', renderStatus);
        window.addEventListener('offline', renderStatus);

        // A page restored from the back/forward cache would show the last chat again,
        // for example to the next student on a shared computer. Start fresh instead.
        window.addEventListener('pageshow', (event) => {
            if (event.persisted) clearChat();
        });

        greet();
        if (!CONFIG.allowedOrigins.includes(window.location.origin)) addNote(TEXT.wrongSite, 'error');
        updateCount();
        renderStatus();
        refreshControls();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
