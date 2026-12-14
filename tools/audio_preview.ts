// Audition page for src/audio/audio.ts. Served by Vite at /tools/audio_preview.html.
import { GameAudio, SFX_NAMES, renderSfxOffline, renderMusicOffline, type MusicMode } from '../src/audio/audio';

const audio = new GameAudio();
const logEl = document.getElementById('log') as HTMLDivElement;
const log = (s: string): void => {
  logEl.textContent += s + '\n';
  logEl.scrollTop = logEl.scrollHeight;
};
(window as unknown as { __audio: GameAudio }).__audio = audio;

function btn(parent: HTMLElement, label: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.dataset.name = label;
  b.addEventListener('click', () => {
    audio.unlock();
    onClick(b);
  });
  b.addEventListener('mouseenter', () => audio.play('uiHover'));
  parent.appendChild(b);
  return b;
}

const musicEl = document.getElementById('music') as HTMLDivElement;
const modes: MusicMode[] = ['off', 'menu', 'battle', 'intense', 'victory', 'defeat'];
for (const m of modes) {
  btn(musicEl, m, (b) => {
    musicEl.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    audio.music(m);
    log(`music -> ${m}`);
  });
}

const sfxEl = document.getElementById('sfx') as HTMLDivElement;
for (const n of SFX_NAMES) {
  btn(sfxEl, n, () => {
    audio.play(n);
    log(`sfx ${n}`);
  });
}

const vol = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const applyVol = (): void => audio.setVolumes(+vol('vMaster').value, +vol('vMusic').value, +vol('vSfx').value);
for (const id of ['vMaster', 'vMusic', 'vSfx']) vol(id).addEventListener('input', applyVol);

(document.getElementById('stress') as HTMLButtonElement).addEventListener('click', () => {
  audio.unlock();
  let n = 0;
  const id = setInterval(() => {
    for (let i = 0; i < 6; i++) audio.play(i % 2 ? 'hit' : 'slash', { pan: Math.random() * 2 - 1 });
    if (++n >= 10) {
      clearInterval(id);
      log('stress: 60 plays requested (voice cap + rate limit should thin them)');
    }
  }, 20);
});

(document.getElementById('spatial') as HTMLButtonElement).addEventListener('click', () => {
  audio.unlock();
  let x = -45;
  const id = setInterval(() => {
    audio.playAt('arrow', x, 0, 0, 0);
    x += 5;
    if (x > 45) clearInterval(id);
  }, 150);
  log('spatial: arrow from x=-45 to 45 (silent beyond 40)');
});

function stats(buf: AudioBuffer): { peak: number; rms: number; nan: boolean } {
  let peak = 0;
  let sum = 0;
  let nan = false;
  let n = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = d[i] as number;
      if (!Number.isFinite(v)) nan = true;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
      n++;
    }
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, n)), nan };
}

interface Row { name: string; peak: number; rms: number; ok: boolean }
const results: Row[] = [];
(window as unknown as { __offline: Row[] }).__offline = results;

(document.getElementById('offline') as HTMLButtonElement).addEventListener('click', async () => {
  results.length = 0;
  log('offline render...');
  for (const n of SFX_NAMES) {
    const s = stats(await renderSfxOffline(n, 5));
    const ok = !s.nan && s.peak > 0.01 && s.peak < 1.5;
    results.push({ name: n, peak: s.peak, rms: s.rms, ok });
    log(`${ok ? 'OK  ' : 'BAD '} sfx ${n.padEnd(13)} peak ${s.peak.toFixed(3)} rms ${s.rms.toFixed(4)}`);
  }
  for (const m of ['menu', 'battle', 'intense', 'victory', 'defeat'] as const) {
    const s = stats(await renderMusicOffline(m, 10));
    const ok = !s.nan && s.peak > 0.01 && s.peak < 1.5;
    results.push({ name: 'music:' + m, peak: s.peak, rms: s.rms, ok });
    log(`${ok ? 'OK  ' : 'BAD '} music ${m.padEnd(11)} peak ${s.peak.toFixed(3)} rms ${s.rms.toFixed(4)}`);
  }
  log(`offline done: ${results.filter((r) => r.ok).length}/${results.length} ok`);
});
