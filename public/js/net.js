// WebSocket-Client mit sauberem Offline-Fallback
export class Net {
  constructor() { this.ws = null; this.on = {}; this.connected = false; this.id = null; }
  connect(join) {
    return new Promise((resolve) => {
      let done = false; const fin = (ok) => { if (!done) { done = true; resolve(ok); } };
      try {
        const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
        ws.onopen = () => { this.connected = true; ws.send(JSON.stringify({ t: 'join', ...join })); };
        ws.onmessage = (e) => {
          let m; try { m = JSON.parse(e.data); } catch { return; }
          if (m.t === 'welcome') { this.id = m.id; fin(true); }
          this.on[m.t]?.(m);
        };
        ws.onclose = () => { this.connected = false; this.on.close?.(); fin(false); };
        ws.onerror = () => fin(false);
        setTimeout(() => fin(false), 4000);
      } catch { fin(false); }
    });
  }
  send(o) { if (this.connected && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
}
