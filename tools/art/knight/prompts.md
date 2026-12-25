# Prompts for the knights

12 lines, 4 stages each. One picture = ONE stage: painted whole, alone, so that nothing is cut off or hidden behind a neighbour. `tools/gen-knights.py` then bends the whole picture: wings, cloth and the weapon arm each move by their own amount.

Order of work for one line: make stage 4 first. Make stages 3, 2 and 1 with stage 4 attached, so that it stays the same character. Save as `<line>-<stage>.webp`, for example `seraph-4.webp`, and give it a row in the tool's `RIG`.

Attach: `seraph-4.webp` (style and level of detail), and stage 4 of the same line once there is one. Painting the four stages in one conversation keeps the character the same too.

```
Dark fantasy concept art in the spirit of FromSoftware games: mythic, ornate,
solemn, holy and decayed at once. An original design, not an existing game
character. Match the style, light and level of detail of the attached picture.

Paint ONE character, alone, full body, centered: <STAGE>.

A natural, dynamic pose, turned slightly to the right. The arm with the weapon
is held clearly away from the head and the body, and the hand truly grips the
weapon. Wings, cloak and weapon do not cover each other. Lavish detail on large
shapes: engraved gold filigree, layered plates, flowing torn silk, relics. The
silhouette must read at 200 pixels tall. Cold moonlight from the upper left,
golden rim light from the right.

The whole figure is inside the picture, with every wing tip, the weapon and the
cloak, and an empty margin of 10 percent on all sides. Crisp edges. NO glow, NO
aura, NO sparks, NO smoke around the figure: light is added later. Background:
one flat solid magenta (#FF00FF), no ground, no cast shadow, no text.
Square image, 1024x1024.
```

In place of `<STAGE>` put the name of the line and the text of ONE number, for example: `Fallen Seraph, a demigod with six vast wings, ...`.

## Ash (commits, edits)

**`ash-1-cinder`** (common)
```
Cinder Knight. 1: soot-stained squire in scorched leather, leaning on a chipped
sword. 2: black plate with ember cracks, half cloak burning at the hem, sword on
the shoulder. 3: horned helm with fire inside the visor, wavy flaming greatsword
in a low lunge. 4: lord of ash, crown of floating coals, cloak of living smoke,
greatsword of molten glass planted before him.
```
**`ash-2-dragon`** (rare)
```
Dragon Lancer. 1: hunter in scale hide with a harpoon. 2: helm shaped as a
dragon jaw, scaled plate, red silk sash, spear thrust. 3: one arm turned into a
dragon claw, tattered wing used as a cloak, twin lightning spears. 4: dragon
demigod, great ribbed wings half open, gold and obsidian scales, halo of red
lightning, a spear taller than himself.
```
**`ash-3-sun`** (epic)
```
Herald of the Dying Sun. 1: barefoot pilgrim with a tarnished brass sun mask.
2: brass plate with sun rays on the shoulders, white and saffron robes, flail
burner. 3: great radiant disc fixed behind the head, sunflower-shaped pauldrons,
burning halberd. 4: solar saint floating just above the ground, face a disc of
light, six arms of golden flame, robes turning into fire.
```
**`ash-4-forge`** (legendary)
```
The Forge God. 1: masked smith with a huge hammer over the shoulder. 2: plate
that is an open furnace at the chest, chains, anvil shield. 3: giant with four
arms, each with a tool, molten gold running through carved runes. 4: god of the
forge, crown of floating unfinished swords, body of black iron and flowing gold,
hammer holding a small star.
```

## Judge (tests, proofs)

**`judge-1-chain`** (common)
```
Chained Confessor. 1: monk in sackcloth with a chain and an iron book. 2: silver
half plate over a split robe, prayer strips, bell mace. 3: tall veiled mitre,
cloak of written parchment, chains floating around him. 4: high confessor on a
swirl of pages, ring of keys as a halo, a staff with a great silver bell.
```
**`judge-2-moon`** (rare)
```
Moon Blade. 1: young swordsman in a blue travel cloak with a crystal shard.
2: slender silver plate, pointed wide-brim helm, pale blue silk, curved blade.
3: crescent moon crest, crystal pauldrons, four-layer cape of night sky, two
blades crossed. 4: moon sovereign, full moon behind the shoulders, long white
hair, gown of plate and starlight, greatsword of clear ice.
```
**`judge-3-seraph`** (epic)
```
Fallen Seraph. 1: wounded knight in white linen, one broken stump of a wing.
2: ivory and gold plate, one grey wing, blindfold, long spear. 3: four wings,
winged helm covering the eyes, golden braids of filigree, spear and round mirror
shield. 4: six vast wings, some feathers turned to gold blades, broken halo,
torn holy banners flowing from the waist, descending with sword raised.
```
**`judge-4-scales`** (legendary)
```
The Faceless Arbiter. 1: slim figure in grey wrappings, smooth porcelain mask.
2: porcelain plate mended with gold seams, executioner sword held level. 3: three
masks turning around the head, robe of white marble folds, great scales on a
chain. 4: god of judgement, body of cracked white marble and gold, ring of eyes
and a double halo, one hand holding the scales, one a sword of light.
```

## Warden (subagents)

**`warden-1-wolf`** (common)
```
Wolf Warden. 1: trapper in grey furs with an axe. 2: wolf pelt over iron plate,
twin axes, running pose. 3: wolf-head helm, mantle of three pelts, bone tusk
shoulders, great curved axe. 4: wolf lord, ghostly pack of wolves forming his
cloak, antler and fang crown, moonlit fur, greatsword in the back grip.
```
**`warden-2-bone`** (rare)
```
King of Bones. 1: gravedigger with a lantern and a spade. 2: rib cage breastplate,
skull shoulders, ragged purple cape, scythe. 3: helm grown into a crown of
finger bones, tall collar of vertebrae, spectral hands holding the cape. 4: death
king, throne of bones carried on his back like a halo, royal purple and gold
burial robes, scythe of a dragon's jaw.
```
**`warden-3-rose`** (epic)
```
Thorn Marshal, a woman. 1: scout in green leather with a rapier. 2: dark green
and gold plate shaped as leaves, rose at the shoulder, flowing red hair. 3: helm
of golden thorns, cape made of petals, whip of living roses. 4: queen of thorns,
great bloom of crimson petals opening behind her like wings, gown of plate and
roots, long blade grown from a stem.
```
**`warden-4-tree`** (legendary)
```
Avatar of the Golden Tree. 1: old warden with a wooden shield and a glowing twig.
2: bark and bronze plate, cloak of golden leaves, branch spear. 3: great golden
antlers of living branches, roots wrapped around one arm, shield with a shining
tree. 4: demigod of the tree, body of gold wood and light, crown of branches full
of glowing leaves, leaves swirling around, a great hammer of rooted amber.
```
