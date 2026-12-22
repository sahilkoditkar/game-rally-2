# Rook Rally

A 3D rally time trial for the browser, on phones and laptops. It is plain
JavaScript with [three.js](https://threejs.org). There are no image, model or
sound files: every road, car, tree, note and noise is made by code when the
game runs. The only bundled extras are three.js and one typeface.

## Play

```bash
npm start
```

Then open <http://localhost:8080>. There is nothing to install or build. The
game is made of ES modules, so it needs a web server (any will do) rather than
opening `index.html` straight from disk.

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Steer | A D or ← → | Left stick | Left pad, slide |
| Throttle | W or ↑ | Right trigger | Held for you, or Gas |
| Brake, reverse | S or ↓ | Left trigger | Brake |
| Handbrake | Space | A | Drift |
| Reset (+2 s) | R | Y | Reset |
| Camera | C | | Settings |

**Stage** is one road against the clock. **Rally** is a region's three stages
on one clock. **Daily** is a new road each date, the same for everybody.
**Duel** is two drivers on a split screen: W A S D and Space against the arrow
keys and right Shift, or half a phone each.

A gate counts if any part of the car passes between its posts. A missed gate
costs 5 seconds and a reset costs 2.

## How it fits together

| File | What it does |
|---|---|
| `js/main.js` | Screens, main loop, fixed 120 Hz physics, drawing |
| `js/track.js` | The 15 stages, the daily, road shapes, hills, jumps, gates |
| `js/car.js` | How the Rook drives, tuning levels, the autopilot |
| `js/rules.js` | Clock, gates, penalties, the off-course watchdog |
| `js/notes.js` | Pace notes, read from the shape of the road |
| `js/progress.js`, `js/economy.js` | Par, medals, saving, credits, garage |
| `js/ghost.js` | Recording and replaying your best run |
| `js/assist.js`, `js/tutorial.js` | Auto accelerate, first-race tips |
| `js/scenery.js`, `js/shapes.js`, `js/carmodel.js`, `js/effects.js` | Everything you see |
| `js/audio.js` | Everything you hear, music included |
| `js/input.js`, `js/hud.js`, `js/ui.js`, `js/camera.js`, `js/quality.js` | Controls, screens, cameras, automatic graphics level |

Par times are not typed in anywhere. The autopilot drives each stage in the
standard car when it is first opened, and medals are set from its time. The
physics must therefore stay deterministic: use `makeRng`, never `Math.random`,
in anything that can change a time, and leave tuning level 0 at exactly 1.

## Working on it

```bash
npm test
```

```bash
npm run stages
```

The first checks that every stage can be driven cleanly, along with the rules,
ghosts, notes and garage. The second prints each stage's length, par, corners
and jump distances, which is the quickest way to see what a change did.

```bash
npm run handling
```

This one drives circles, slides and handbrake turns on a flat pad and prints
turn-in time, cornering force, slide angles and recovery. Use it when tuning
`js/car.js`: the car has four sprung wheels, weight that moves between the
axles and tyres that grip best when they slip a little. The arcade helping
hands on top of that are marked "Help" in the code.
