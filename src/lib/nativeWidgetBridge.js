// Only exists inside the Capacitor Android shell (native/android .../MainActivity.kt).
// In a browser or an installed PWA it does nothing.
export function pushWidgetState(state) {
  const bridge = typeof window !== 'undefined' ? window.ShepherdWidget : null;
  if (!bridge?.updateState) return;
  try {
    bridge.updateState(JSON.stringify(state));
  } catch (_) {
    /* the shell is older than this build */
  }
}

export const hasNativeWidget = () =>
  typeof window !== 'undefined' && !!window.ShepherdWidget?.updateState;