// Visitor count (today and total) shown just above the bottom ad.
// Each page load counts once with the singaseong-visits Worker, which stores only numbers per Seoul date.
// Nothing about the visitor is sent: no cookies (credentials: 'omit'), no ID, no chat text.
(() => {
    'use strict';
    const COUNTER = '/chatwithsingaseong/api/visits/hit?page=chat';   // the counter Worker, on this site
    const box = document.getElementById('visit-count');
    if (!box || !window.fetch) return;
    const format = (n) => Number(n).toLocaleString('ko-KR');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    fetch(COUNTER, { method: 'POST', credentials: 'omit', cache: 'no-store', signal: controller.signal })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
            if (!data || data.type !== 'count' || !Number.isFinite(data.today) || !Number.isFinite(data.total)) return;
            box.textContent = `오늘 방문 ${format(data.today)} · 전체 ${format(data.total)}  |  Visits today ${format(data.today)} · Total ${format(data.total)}`;
            box.hidden = false;
        })
        .catch(() => { /* The count is optional: if it fails, it stays hidden and the chat is unaffected. */ })
        .finally(() => clearTimeout(timer));
})();
