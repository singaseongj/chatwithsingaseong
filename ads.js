// Bottom banner ad (Google AdSense), the same display unit as the rest of singaseong.uk.
// Students use this page, so only non-personalized ads are requested. The chat is never given to the ad script.
// adsbygoogle.js is loaded without "?client=", so AdSense Auto ads (in-page, anchor or full-screen ads)
// cannot place extra ads on this page; only the one banner below the message box is shown.
(() => {
    'use strict';
    const ads = (window.adsbygoogle = window.adsbygoogle || []);
    ads.requestNonPersonalizedAds = 1;
    try {
        ads.push({});
    } catch (error) {
        // An ad blocker or a failed ad must never affect the chat.
    }
})();
