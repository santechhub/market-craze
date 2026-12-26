// Opens a stock in the Robinhood mobile app when it is installed, else on robinhood.com.
// Orders are always placed inside Robinhood, behind its own sign-in and order review.

export function robinhoodWebUrl(symbol: string) {
  return `https://robinhood.com/us/en/stocks/${encodeURIComponent(symbol)}/`;
}

export function openInRobinhood(symbol: string, e: { preventDefault(): void }) {
  const ua = navigator.userAgent;
  const web = robinhoodWebUrl(symbol);
  const sym = encodeURIComponent(symbol);

  if (/Android/i.test(ua)) {
    // Android opens the app if installed, otherwise follows the fallback URL.
    e.preventDefault();
    window.location.href =
      `intent://instrument/?symbol=${sym}#Intent;scheme=robinhood;package=com.robinhood.android;` +
      `S.browser_fallback_url=${encodeURIComponent(web)};end`;
    return;
  }

  const iOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (!iOS) return; // Desktop: let the normal link open the website in a new tab.

  // iOS: try the app; if the page is still in front shortly after, the app isn't installed.
  e.preventDefault();
  let left = false;
  const onHide = () => {
    if (document.hidden) left = true;
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", onHide);
  window.location.href = `robinhood://instrument/?symbol=${sym}`;
  setTimeout(() => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", onHide);
    if (!left && !document.hidden) window.location.href = web;
  }, 1500);
}
