import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { nativeCaptureArgs, startNativeCapture } from '../src/nativeCapture.js';
const opts = {enc:'h264_nvenc',height:1080,fps:60,width:1920,sourceHeight:1080,quality:'standard'};
const args = nativeCaptureArgs(opts);
assert.equal(args[args.indexOf('-b:v') + 1], '24M');
assert.equal(nativeCaptureArgs({...opts,height:1440,width:2560,sourceHeight:1440})[args.indexOf('-b:v') + 1], '40M');
assert.ok(nativeCaptureArgs({...opts,width:2560,sourceHeight:1440}).some(s => s.includes('flags=bicubic')));
assert.ok(args.some(s => s.includes('ddagrab=output_idx=0:framerate=60')));
assert.ok(!args.some(s => s.includes('hwdownload')), 'NVIDIA taille native reste sur le GPU');
assert.ok(nativeCaptureArgs({...opts,enc:'h264_amf'}).some(s => s.includes('hwdownload')));
assert.ok(!nativeCaptureArgs({...opts,enc:'h264_amf'}).some(s => s.includes('scale=')), 'AMD 1080p natif sans filtre de redimensionnement');
const secondary = nativeCaptureArgs({...opts, adapter:1, output:2});
assert.ok(secondary.includes('d3d11va=desktop:1'));
assert.ok(secondary.some(s => s.includes('ddagrab=output_idx=2')));
assert.equal(args[args.indexOf('-maxrate') + 1], '48M', 'marge pour les scènes rapides');
const high = nativeCaptureArgs({...opts,enc:'h264_amf',quality:'high'});
assert.equal(high[high.indexOf('-b:v')+1], '40M');
assert.equal(high[high.indexOf('-vbaq')+1], '1');
assert.equal(high[high.indexOf('-preanalysis')+1], '0', 'pas de préanalyse GPU coûteuse');
assert.equal(args[args.indexOf('-cluster_size_limit') + 1], '16777216', 'clusters de replay bornés par la durée, pas 32 Ko');
assert.throws(() => nativeCaptureArgs({...opts, output:-1}));
assert.throws(()=>nativeCaptureArgs({...opts,enc:'libx264'}));
assert.ok(!nativeCaptureArgs({...opts,width:1280,sourceHeight:720,enc:'h264_amf'}).some(s => s.includes('scale=')), 'pas de redimensionnement inutile ni agrandissement');
const child = () => { const p = new EventEmitter();p.stdout=new EventEmitter();p.stderr=new EventEmitter();p.stdout.pause=()=>{};p.stdout.resume=()=>{};p.kill=()=>p.killed=true;return p; };
let p=child(), chunks=0, failures=0;
const capture=startNativeCapture('fake',opts,async()=>chunks++,()=>failures++,()=>p);
p.stdout.emit('data',Buffer.from('header'));await capture.ready;await new Promise(r=>setImmediate(r));
assert.equal(chunks,1);assert.ok(capture.startedAt>0);
p.emit('close',1);assert.equal(failures,1);assert.ok(p.killed);
p=child();const stopped=startNativeCapture('fake',opts,()=>{},()=>failures++,()=>p);
const rejected=assert.rejects(stopped.ready,/arrêtée/);stopped.stop();await rejected;p.emit('close',0);assert.equal(failures,1);
p=child();const failed=startNativeCapture('fake',opts,()=>{},()=>failures++,()=>p);
const unavailable=assert.rejects(failed.ready,/indisponible/);p.emit('error',Error('indisponible'));await unavailable;
console.log('✅ Native : source DDA, encodeur matériel, sans upscale, arrêt et erreur de démarrage');

// Relevés progress fragmentés : FPS encodées réellement pendant l'intervalle.
const realNow = Date.now; let now = 0, measured;
try {
  Date.now = () => now;
  p=child();
  const monitored=startNativeCapture('fake',{...opts,onStats:s=>measured=s},()=>{},()=>{},()=>p);
  p.stdout.emit('data',Buffer.from('header')); await monitored.ready;
  p.stderr.emit('data',Buffer.from('frame=0\ndup_frames=0\ndrop_frames=0\nprogress=continue\n'));
  now=1000;
  p.stderr.emit('data',Buffer.from('frame=60\ndup_fra'));
  p.stderr.emit('data',Buffer.from('mes=2\ndrop_frames=1\nprogress=continue\n'));
  assert.equal(measured.fps,60); assert.equal(measured.duplicates,2); assert.equal(measured.dropped,1);
  monitored.stop();
} finally { Date.now = realNow; }
console.log('✅ Cadence : relevés fragmentés, FPS, répétitions et pertes mesurées');

// 0.10 : Ultra (qualité constante), H.265, résolution native, 120 i/s.
const ultraAmd = nativeCaptureArgs({...opts, enc:'h264_amf', quality:'ultra'});
assert.equal(ultraAmd[ultraAmd.indexOf('-rc')+1], 'cqp', 'AMD Ultra en qualité constante');
assert.equal(ultraAmd[ultraAmd.indexOf('-quality')+1], 'quality');
assert.ok(!ultraAmd.includes('-b:v'), 'pas de débit cible qui écrase les scènes rapides');
const ultraNv = nativeCaptureArgs({...opts, quality:'ultra'});
assert.equal(ultraNv[ultraNv.indexOf('-cq')+1], '15'); assert.equal(ultraNv[ultraNv.indexOf('-b:v')+1], '0');
const hevc = nativeCaptureArgs({...opts, enc:'hevc_amf', quality:'ultra'});
assert.equal(hevc[hevc.indexOf('-profile:v')+1], 'main', 'profil HEVC valide');
const native = nativeCaptureArgs({...opts, enc:'h264_amf', height:0, width:2560, sourceHeight:1440});
assert.ok(!native.some(s => s.includes('scale=')), 'résolution native sans redimensionnement');
assert.ok(nativeCaptureArgs({...opts, fps:120}).some(s => s.includes('framerate=120')));
assert.ok(!nativeCaptureArgs({...opts, enc:'h264_qsv', quality:'ultra'}).includes('-maxrate'), 'QSV en ICQ pur');
console.log('✅ Native 0.10 : Ultra, H.265, natif, 120 i/s');
