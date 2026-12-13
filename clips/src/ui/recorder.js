// Les fragments arrivent dans l’ordre ; le processus principal reconstruit les clusters WebM.
let streams = [], recs = [], contexts = [], generation = 0;
function stopCapture() {
  for (const r of recs) if (r.state !== 'inactive') r.stop();
  recs = [];
  for (const s of streams) s.getTracks().forEach(t => t.stop());
  streams = [];
  for (const c of contexts) void c.close().catch(() => {});
  contexts = [];
}
window.rec.onStart(async (id, o = {}) => {
  const gen = ++generation; stopCapture();
  const own = stream => {
    if (gen !== generation) { stream.getTracks().forEach(t => t.stop()); throw Error('Capture annulée'); }
    streams.push(stream); return stream;
  };
  const h = o.height === 0 ? 2160 : [720, 1080, 1440].includes(o.height) ? o.height : 1080, fps = o.fps === 30 ? 30 : 60;
  const high = ['high', 'ultra'].includes(o.quality);
  const bitrate = Math.round((h >= 1440 ? (o.quality === 'ultra' ? 80 : high ? 64 : 40) : h === 1080 ? (o.quality === 'ultra' ? 50 : high ? 40 : 24) : (high ? 20 : 12)) * (fps === 60 ? 1 : 0.65) * 1_000_000);
  try {
    const captureHeight = o.nativeVideo ? 16 : h;
    const video = { width: { ideal: Math.round(captureHeight * 16 / 9), max: Math.round(captureHeight * 16 / 9) }, height: { ideal: captureHeight, max: captureHeight }, frameRate: { ideal: fps, max: fps } };
    const legacy = { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: Math.round(captureHeight * 16 / 9), maxHeight: captureHeight, maxFrameRate: fps } };
    const desktopAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000, channelCount: 2, suppressLocalAudioPlayback: false };
    const screen = own(await navigator.mediaDevices.getDisplayMedia({ video, audio: o.audio !== false ? desktopAudio : false })
      .catch(() => navigator.mediaDevices.getUserMedia({ audio: o.audio === false ? false : { mandatory: { chromeMediaSource: 'desktop' } }, video: legacy }))
      .catch(() => navigator.mediaDevices.getDisplayMedia({ video, audio: false })));
    const videoTrack = screen.getVideoTracks()[0];
    if (videoTrack && !o.nativeVideo) {
      videoTrack.contentHint = 'motion';
      // Appliquer aussi après sélection : la valeur par défaut de la source peut rester à 30 i/s.
      if (videoTrack.applyConstraints) await videoTrack.applyConstraints({ frameRate: { ideal: fps, max: fps }, width: { ideal: Math.round(captureHeight * 16 / 9), max: Math.round(captureHeight * 16 / 9) }, height: { ideal: captureHeight, max: captureHeight } }).catch(() => {});
    }
    if (o.audio !== false && !screen.getAudioTracks().length) {
      const alt = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop' } }, video: { mandatory: { chromeMediaSource: 'desktop', maxWidth: 16, maxHeight: 16 } } }).catch(() => null);
      if (alt) { own(alt); const track = alt.getAudioTracks()[0]; alt.getVideoTracks().forEach(t => t.stop()); if (track) screen.addTrack(track); }
    }
    for (const track of screen.getAudioTracks()) if (track.applyConstraints) await track.applyConstraints({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000, channelCount: 2 }).catch(() => {});
    const micConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000, channelCount: 1 };
    let mic = null;
    if (o.mic) {
      // Jamais un câble audio virtuel (Virtual Audio Cable, VB-Cable, Voicemeeter…) : il ne contient pas ta voix,
      // et les versions d’essai y glissent une voix « trial » toutes les quelques secondes.
      const VIRTUAL = /virtual|cable|vb-audio|voicemeeter|vaio|\bline \d|steam streaming|manycam|droidcam|ivcam|e2esoft|camo|obs-?/i;
      const devices = ((await Promise.resolve(navigator.mediaDevices.enumerateDevices?.()).catch(() => [])) ?? []).filter(d => d.kind === 'audioinput' && d.deviceId);
      const real = devices.filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications' && !VIRTUAL.test(d.label));
      const chosen = devices.find(d => d.deviceId === o.micId);
      const byDefault = devices.find(d => d.deviceId === 'default');
      const pick = chosen && !VIRTUAL.test(chosen.label) ? chosen
        : real.find(d => byDefault && byDefault.groupId === d.groupId) ?? real.find(d => /micro|mic|maono|headset|casque|usb/i.test(d.label)) ?? real[0] ?? null;
      const raw = await navigator.mediaDevices.getUserMedia({ audio: pick ? { ...micConstraints, deviceId: { exact: pick.deviceId } } : micConstraints })
        .catch(() => navigator.mediaDevices.getUserMedia({ audio: micConstraints })).catch(() => null);
      const used = raw?.getAudioTracks()[0]?.label ?? '';
      if (raw && gen === generation) window.rec.state(`micdev:${used}${VIRTUAL.test(used) ? '|virtuel' : ''}${chosen && pick !== chosen ? '|remplace' : ''}`);
      if (raw) {
        own(raw);
        // Certains micros (USB, virtuels, logiciels de micro) envoient des horodatages qui sautent :
        // MediaRecorder ne gardait alors qu’1 s sur 6 et des bouts de voix isolés.
        // Passer par l’horloge Web Audio donne une piste continue, à vitesse réelle.
        try {
          const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'playback' });
          await ctx.resume();
          const dest = ctx.createMediaStreamDestination(); dest.channelCount = 1;
          ctx.createMediaStreamSource(raw).connect(dest);
          contexts.push(ctx); mic = dest.stream;
        } catch { mic = raw; }
      }
    }
    if (gen !== generation) return;
    // Un profil h264 SEUL peut être annoncé compatible tout en supprimant l’audio.
    const types = screen.getAudioTracks().length ? ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'] : ['video/webm;codecs=h264', 'video/webm;codecs=vp8'];
    const mimeType = types.find(m => MediaRecorder.isTypeSupported(m));
    if (!mimeType && !o.nativeVideo) throw Error('Aucun encodeur compatible avec les pistes demandées.');
    let v;
    if (o.nativeVideo) {
      screen.getVideoTracks().forEach(t => t.stop());
      if (screen.getAudioTracks().length) v = new MediaRecorder(new MediaStream(screen.getAudioTracks()), { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 320_000 });
    } else v = new MediaRecorder(screen, { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: 320_000, videoKeyFrameIntervalDuration: 1000 });
    const m = mic?.getAudioTracks().length ? new MediaRecorder(mic, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256_000 }) : null;
    for (const [r, kind] of [[v, o.nativeVideo ? 'game' : 'video'], [m, 'mic']]) {
      if (!r) continue;
      let pending = Promise.resolve();
      r.ondataavailable = e => {
        if (!e.data.size) return;
        pending = pending.then(async () => { const bytes = await e.data.arrayBuffer(); if (gen === generation) window.rec.chunk(bytes, kind); }).catch(err => { if (gen === generation) window.rec.state(`error:${err.message}`); });
      };
      r.onerror = e => { if (gen === generation) { window.rec.state(`error:${e.error?.message ?? 'encodeur'}`); generation++; stopCapture(); } };
      recs.push(r);
    }
    for (const stream of [screen, mic].filter(Boolean)) for (const track of stream.getTracks()) track.addEventListener('ended', () => {
      if (gen === generation) { window.rec.state('error:La capture ou le périphérique audio a été déconnecté. Relance le replay.'); generation++; stopCapture(); }
    });
    for (const r of recs) r.start(1000);
    window.rec.state(['on', o.audio !== false && !screen.getAudioTracks().length ? 'noaudio' : '', o.mic && !m ? 'nomic' : ''].filter(Boolean).join(':'));
  } catch (err) { if (gen === generation) { window.rec.state(`error:${err?.message ?? err}`); generation++; stopCapture(); } }
});
window.rec.onStop(() => { generation++; stopCapture(); });
