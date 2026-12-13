// Manette PlayStation : rester appuyé sur le pavé tactile garde un clip (lecture HID, sans pilote ni logiciel en plus).
const SONY = 0x054c;
const PADS = { 0x05c4: 'ds4', 0x09cc: 'ds4', 0x0ba0: 'ds4', 0x0ce6: 'ds5', 0x0df2: 'ds5' };

/** Le pavé tactile est-il enfoncé dans ce rapport HID ? (USB et Bluetooth, DualShock 4 et DualSense) */
export function touchpadDown(kind, data) {
  const id = data[0];
  let b;
  if (kind === 'ds5') b = id === 0x31 ? data[11] : id === 0x01 ? (data.length >= 64 ? data[10] : data[7]) : undefined;
  else b = id === 0x11 ? data[9] : id === 0x01 ? data[7] : undefined;
  return b === undefined ? null : Boolean(b & 0x02);
}

/** Appui long : déclenche une seule fois après `hold` ms d’appui continu (minuterie : certains modes Bluetooth
 *  n’envoient un rapport qu’au changement d’état), puis attend le relâchement. */
export function holdDetector(hold, onHold, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null, down = false;
  return state => {
    if (state === null || state === down) return;
    down = state;
    clearTimer(timer); timer = null;
    if (down) timer = setTimer(() => { timer = null; if (down) onHold(); }, hold);
  };
}

/** Surveille les manettes branchées ; renvoie une fonction d’arrêt. */
export function watchPads(onHold, { hold = 2000, loadHid = () => import('node-hid') } = {}) {
  let stopped = false, scan = null;
  const open = new Map();
  const tick = async () => {
    if (stopped) return;
    try {
      const HID = (await loadHid()).default ?? await loadHid();
      const list = (await HID.devicesAsync()).filter(d => d.vendorId === SONY && PADS[d.productId] && d.path && !open.has(d.path));
      for (const d of list) {
        const dev = await HID.HIDAsync.open(d.path).catch(() => null);
        if (!dev) continue;
        if (stopped) { dev.close(); break; }
        const check = holdDetector(hold, onHold);
        open.set(d.path, dev);
        dev.on('data', data => check(touchpadDown(PADS[d.productId], data)));
        dev.on('error', () => { open.delete(d.path); dev.close().catch?.(() => {}); });
      }
    } catch { /* Module HID absent ou manette occupée : nouvelle tentative plus tard. */ }
    if (!stopped) scan = setTimeout(tick, 5000);
  };
  void tick();
  return () => { stopped = true; clearTimeout(scan); for (const dev of open.values()) { try { dev.close(); } catch { /* fermé */ } } open.clear(); };
}
