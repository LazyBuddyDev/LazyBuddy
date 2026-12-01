// Fullscreen the stage so overlays and controls remain available.
export function mediaFullscreen(stage: HTMLElement, changed: (active: boolean) => void, failed: (message: string) => void) {
  const doc = stage.ownerDocument;
  let enabled = false, disposed = false, busy = false, generation = 0;
  const sync = () => changed(doc.fullscreenElement === stage);
  async function exit() {
    if (doc.fullscreenElement !== stage) return;
    try { await doc.exitFullscreen(); }
    catch { if (!disposed) failed('退出全屏失败，请重试'); }
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' && doc.fullscreenElement === stage) {
      event.preventDefault(); void exit();
    }
  }
  return {
    setEnabled(value: boolean) {
      if (disposed || enabled === value) return;
      enabled = value;
      if (!value) generation++;
      if (enabled) { doc.addEventListener('fullscreenchange', sync); doc.addEventListener('keydown', key); sync(); }
      else { doc.removeEventListener('fullscreenchange', sync); doc.removeEventListener('keydown', key); changed(false); void exit(); }
    },
    async toggle() {
      if (!enabled || disposed || busy) return;
      busy = true;
      const ticket = generation;
      try {
        if (doc.fullscreenElement === stage) await doc.exitFullscreen();
        else await stage.requestFullscreen();
      } catch { if (enabled && !disposed) failed('切换全屏失败，请重试'); }
      finally {
        busy = false;
        if (!enabled || disposed || ticket !== generation) await exit();
        else sync();
      }
    },
    destroy() {
      disposed = true; enabled = false;
      doc.removeEventListener('fullscreenchange', sync); doc.removeEventListener('keydown', key);
      void exit();
    }
  };
}
