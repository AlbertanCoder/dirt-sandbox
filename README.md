# Dirt Sandbox

A small excavator game in the browser where the dirt is the star. **Play it:** https://albertancoder.github.io/dirt-sandbox/

Work in progress (stage 3 of 5): a 20-tonne-class excavator and a 30-tonne-class articulated rock truck, built to
published machine dimensions, on a 24 x 24 m pad. Next: tracks that slip and rut, trench walls that cave, then the looks.

## The rock truck works by horn signals, like on site
- Honk once: the waiting truck comes round and backs up toward you (listen for the reverse beeper).
- Honk again to stop it. The driver needs a moment to react and brake, so honk early. Don't honk and he backs into you.
- Load it, then honk to send it away. It hauls the load off and comes back empty.
- The box carries real dirt: it heaps, spills over the sides or off the open tail if overfilled, and the truck squats.

## What the physics does
- Dirt is kept exactly: everything dug out is counted (on screen: "Dirt lost or made 0.000%"). Dug dirt swells 25%.
- Piles and hole walls slide to the real resting angle of loose dirt (about 34 degrees).
- The bucket holds what its real shape can hold (about 1.2 m3 heaped), spills when tipped or swung hard,
  and pours out as a stream of clods that melt back into the ground.
- Digging force comes from soil maths (soil weight and stickiness at the depth of the teeth): bite too deep
  into the clay and the machine slows and stalls.
- Hydraulics share pump oil like the real thing: move several functions at once and each moves slower.
- A full dig-swing-dump cycle takes about 15 seconds, like a real machine with a skilled operator.
- The ground has Edmonton-style layers: black topsoil over brown clay till.

## Controls
Auto dig runs until you touch a control. ISO pattern by default, **P** switches to SAE.
W / S arm out / in, A / D swing, I / K (or arrows) boom down / up, J / L bucket curl / dump,
H honk the horn, Tab drive the tracks, C cab view, mouse drag to look, wheel to zoom, Space auto dig, R start over.
A game controller works too (A = horn). On a phone: two joysticks, two track levers in the middle, and a HONK button.

Built with Three.js and Claude Code. Machines are generic and unbranded.
