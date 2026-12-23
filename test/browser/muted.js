// Apply before navigation in each independent seat, including WebKit.
// Exercise the real sound graph and preferences, leaving the speaker disconnected.
export function mute(target) {
  return target.addInitScript(() => {
    if (window.AudioNode) {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (node, ...args) {
        return node instanceof AudioDestinationNode ? node : connect.call(this, node, ...args);
      };
    }
    document.addEventListener("play", e => {
      if (e.target instanceof HTMLMediaElement) e.target.muted = true;
    }, true);
  });
}

export async function mutedContext(browser, profile) {
  const context = await browser.newContext(profile);
  await mute(context);
  return context;
}

export async function mutedPage(browser, profile) {
  const page = await browser.newPage(profile);
  await mute(page);
  return page;
}
