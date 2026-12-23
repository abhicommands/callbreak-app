import React, { useEffect, useRef, useState } from "react";

// The browser may offer installation while a different screen is visible.
let offer;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  offer = event;
});

export default function InstallApp() {
  const dialog = useRef(null);
  const [installed, setInstalled] = useState(() => navigator.standalone ||
    window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches);
  useEffect(() => {
    function done() { offer = null; setInstalled(true); }
    window.addEventListener("appinstalled", done);
    return () => window.removeEventListener("appinstalled", done);
  }, []);

  async function install() {
    if (offer) {
      const prompt = offer;
      offer = null;
      try {
        await prompt.prompt();
        return;
      } catch { /* Manual instructions also work without an install prompt. */ }
    }
    dialog.current?.showModal();
  }

  if (installed) return null;
  return <>
    <button className="install-link" type="button" onClick={install}>Install</button>
    <dialog ref={dialog} className="install-help" aria-labelledby="install-title">
      <img width="56" height="56" alt="" src="/mark.svg" />
      <h2 id="install-title">Callbreak on your home screen</h2>
      <p><b>iPhone or iPad</b><br />Open this site in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add.</p>
      <p><b>Android</b><br />In Brave or Chrome, open the browser menu and choose Install app or Add to Home screen. Choose Install if offered.</p>
      <p>Launch from the new icon and enter your room code. A web app opens without the address bar. You’ll need an internet connection.</p>
      <button type="button" onClick={() => dialog.current.close()}>Done</button>
    </dialog>
  </>;
}
