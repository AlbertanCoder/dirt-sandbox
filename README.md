# Dirt Sandbox

A small excavator game in the browser where the dirt is the star. **Play it:** https://albertancoder.github.io/dirt-sandbox/

Work in progress (stage 2 of 5): a 20-tonne-class excavator, built to published machine dimensions, digging a
24 x 24 m pad. Next: a self-driving articulated rock truck to load, then the site and the looks.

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
Tab drive the tracks, C cab view, mouse drag to look, wheel to zoom, Space auto dig, R start over.
A game controller works too.

Built with Three.js and Claude Code. Machines are generic and unbranded.
