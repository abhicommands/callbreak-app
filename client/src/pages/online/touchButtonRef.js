// Touch browsers can omit the compatibility click just after a swipe. Activate
// the native button on release, once, while fullscreen still has a user gesture.
export default function touchButtonRef(button) {
  function finish(event) {
    if (!event.cancelable || event.touches.length || event.changedTouches.length !== 1) return;
    const { clientX, clientY } = event.changedTouches[0];
    if (!button.contains(document.elementFromPoint(clientX, clientY))) return;
    event.preventDefault();
    button.click();
  }
  button.addEventListener("touchend", finish, { passive: false });
  return () => button.removeEventListener("touchend", finish);
}
