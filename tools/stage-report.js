// Drives every stage with the built-in driver and prints what it found.
import { STAGES, Track, dailyStage } from '../js/track.js';
import { simulate } from '../js/progress.js';

const list = process.argv[2] === 'daily'
  ? Array.from({ length: 30 }, (_, i) => dailyStage(`2027-01-${String(i + 1).padStart(2, '0')}`))
  : STAGES;
for (const stage of list) {
  const t0 = performance.now();
  const track = new Track(stage);
  const t1 = performance.now();
  const flights = [];
  let top = 0;
  let maxLat = 0;
  const run = simulate(track, {
    onStep(car) {
      top = Math.max(top, car.speed);
      if (car.idx < track.finishIdx) maxLat = Math.max(maxLat, Math.abs(car.ground.lat));
      for (const e of car.events) if (e.type === 'land') flights.push(`${e.dist.toFixed(1)}@${car.idx}`);
    },
  });
  const t2 = performance.now();
  let grade = 0;
  let rmin = 1e9;
  for (let i = 1; i < track.n; i++) {
    grade = Math.max(grade, Math.abs(track.baseY[i] - track.baseY[i - 1]) / 2);
    rmin = Math.min(rmin, 1 / Math.abs(track.k[i]));
  }
  const count = {};
  for (const n of track.notes) count[n.type === 'corner' ? n.grade : n.type] = (count[n.type === 'corner' ? n.grade : n.type] ?? 0) + 1;
  console.log(
    `${stage.id} ${stage.region} ${stage.name}: ${track.length}m par ${run.total.toFixed(1)}s avg ${((track.length / run.raw) * 3.6).toFixed(0)}km/h top ${(top * 3.6).toFixed(0)}`,
    `miss ${run.missed} resets ${run.resets} hits ${run.hits} lat ${maxLat.toFixed(1)}/${track.hw} rmin ${rmin.toFixed(0)} grade ${grade.toFixed(2)} gates ${track.gates.length}`,
    `objs ${track.objects.length} build ${(t1 - t0).toFixed(0)}ms drive ${(t2 - t1).toFixed(0)}ms`,
    JSON.stringify(count),
  );
  if (track.jumps.length || flights.length) console.log('   jumps', track.jumps.map((j) => `${j.size}@${j.idx} v${j.speed.toFixed(0)} s${j.slope.toFixed(2)}`).join(' '), '| flights', flights.join(' '));
}
